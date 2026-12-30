const { app, BrowserWindow, ipcMain, dialog, shell, globalShortcut, screen, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { parseLibraryFolders, scanSteamLibrary, scanEpic } = require('./lib/games');
const { parsePresentMonCsv, summarizeFrames, performanceTips } = require('./lib/fps');

const isWin = process.platform === 'win32';
let mainWin = null, overlayWin = null;
let games = [];
let activeSession = null; // {gameId, startedAt, pid, processName, presentmon, frames[], pollTimer, foundAt, csvPath}
let overlayData = { visible: false, gameName: '', fps: null, frameMs: null, status: 'Nenhum jogo em sessão. Abra um jogo pelo launcher.', startedAt: null };

const dataPath = () => path.join(app.getPath('userData'), 'lume-launcher-data.json');
let store = { favorites: [], todos: {}, manualGames: [], sessions: [], lastFps: {}, achievements: {}, steamMeta: {}, settings: { steamApiKey: '', steamId: '' } };
function loadStore() {
  try { store = { ...store, ...JSON.parse(fs.readFileSync(dataPath(), 'utf8')) }; } catch {}
}
function saveStore() {
  try { fs.mkdirSync(path.dirname(dataPath()), { recursive: true }); fs.writeFileSync(dataPath(), JSON.stringify(store, null, 2)); } catch {}
}
function notify() { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('state:updated'); }

// ---------- Atualização automática (manifesto no repositório) ----------
// Atualizador próprio, sem instalador: lê o update.json no repositório,
// baixa o app.asar novo em base64 (poucos KB), confere o SHA-256 e só
// então oferece "Atualizar e reiniciar". A troca do resources/app.asar é
// feita por um script auxiliar desacoplado que espera o app fechar, faz
// backup (.bak), substitui, relança o app e restaura o backup se falhar.
// Só no app empacotado; em dev (npm start) nada é verificado. O download
// usa a pilha de rede do Chromium (net.fetch) com reserva no fetch do
// Node e três espelhos (raw, jsDelivr, API do GitHub). Erros mostram um
// código curto nas configurações para facilitar o diagnóstico.
const {
  manifestMirrorUrls, packageMirrorUrls, describeUpdateError, updateError,
  validateManifest, evaluateManifest, verifySha256,
} = require('./lib/updater');
let updateState = {
  status: app.isPackaged ? 'idle' : 'dev', // idle|checking|available|downloading|downloaded|not-available|error|dev
  currentVersion: app.getVersion(),
  availableVersion: null,
  percent: null,
  notes: '',
  message: app.isPackaged ? '' : 'Atualização automática só funciona na versão empacotada.',
};
let pendingUpdate = null; // { version, asarPath, sha256 } já baixado e conferido
function setUpdateState(patch) {
  updateState = { ...updateState, ...patch, currentVersion: app.getVersion() };
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('update:status', updateState);
  return updateState;
}
function updateErrorState(err) {
  const code = err ? describeUpdateError(err) : null;
  return setUpdateState({ status: 'error', percent: null,
    message: 'Não foi possível verificar atualizações agora. Tente de novo mais tarde.'
      + (code ? ` (código: ${code})` : '') });
}
// Download pela pilha de rede do Chromium (net.fetch) primeiro: na
// máquina do Erik o fetch global do Node falhava sempre (provável
// firewall/antivírus no exe não assinado), enquanto as capas carregavam
// no renderer. Se o net falhar, tenta o fetch global como reserva.
async function fetchTextOnce(fetchFn, url, headers) {
  // Cache-bust: raw/jsDelivr podem servir cópia em cache por minutos.
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetchFn(`${url}${sep}t=${Date.now()}`, {
    signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': `Lume-Launcher/${app.getVersion()}`, ...headers },
  });
  if (!res.ok) throw updateError(`HTTP ${res.status}`, `HTTP ${res.status} em ${url}`);
  return res.text();
}
async function fetchText(url, headers = {}) {
  const attempts = [];
  if (net && typeof net.fetch === 'function') {
    attempts.push(['Chromium', (u, o) => net.fetch(u, o)]);
  }
  if (typeof fetch === 'function') attempts.push(['Node', fetch]);
  let lastErr = null;
  for (const [stack, fetchFn] of attempts) {
    try {
      return await fetchTextOnce(fetchFn, url, headers);
    } catch (err) {
      console.log(`[update] ${stack} falhou em ${url}:`, err && err.message,
        err && err.cause ? `(${err.cause.code || err.cause.message || err.cause})` : '');
      lastErr = err;
    }
  }
  throw lastErr || updateError('rede', 'nenhuma pilha de rede disponível');
}
// Tenta cada espelho em ordem; `accept(texto)` valida/converte e pode
// lançar para passar ao próximo espelho (ex.: manifesto inválido ou
// pacote de espelho desatualizado cujo hash não confere).
async function fetchFromMirrors(mirrors, accept, what) {
  const failures = [];
  for (const mirror of mirrors) {
    try {
      const text = await fetchText(mirror.url, mirror.headers);
      return accept(text, mirror);
    } catch (err) {
      console.log(`[update] espelho ${mirror.label} (${what}) falhou:`, err && err.message);
      failures.push(`${mirror.label}: ${describeUpdateError(err)}`);
    }
  }
  throw updateError(failures.join(' · '), `todos os espelhos falharam (${what}): ${failures.join(' · ')}`);
}
async function checkForUpdates() {
  if (!app.isPackaged) return setUpdateState({ status: 'dev' });
  if (['checking', 'downloading', 'downloaded'].includes(updateState.status)) return updateState;
  setUpdateState({ status: 'checking', message: 'Verificando atualizações…' });
  try {
    const manifest = await fetchFromMirrors(manifestMirrorUrls(),
      text => validateManifest(JSON.parse(text)), 'manifesto');
    const verdict = evaluateManifest(app.getVersion(), manifest);
    if (verdict === 'none') {
      return setUpdateState({ status: 'not-available', availableVersion: null, percent: null, notes: '',
        message: 'Você já está na versão mais recente.' });
    }
    if (verdict === 'needs-full') {
      return setUpdateState({ status: 'error', availableVersion: manifest.version, percent: null,
        message: `A versão ${manifest.version} exige baixar o pacote completo de novo (sua versão é antiga demais para a atualização leve).` });
    }
    setUpdateState({ status: 'available', availableVersion: manifest.version, percent: 0, notes: manifest.notes,
      message: `Atualização disponível: versão ${manifest.version}. Baixando…` });
    setUpdateState({ status: 'downloading', percent: 50, message: 'Baixando atualização…' });
    // Nunca aplicar sem o hash conferido; espelho com pacote velho ou
    // adulterado é descartado e o próximo espelho é tentado.
    const asar = await fetchFromMirrors(packageMirrorUrls(manifest.asarUrl), text => {
      const buf = Buffer.from(text.replace(/\s+/g, ''), 'base64');
      if (!buf.length || !verifySha256(buf, manifest.sha256)) {
        throw updateError('hash não confere', 'pacote baixado não confere com o SHA-256 do manifesto');
      }
      return buf;
    }, 'pacote');
    const dir = path.join(app.getPath('userData'), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    const asarPath = path.join(dir, `app-${manifest.version}.asar`);
    fs.writeFileSync(asarPath, asar);
    pendingUpdate = { version: manifest.version, asarPath, sha256: manifest.sha256 };
    return setUpdateState({ status: 'downloaded', availableVersion: manifest.version, percent: 100,
      notes: manifest.notes,
      message: `Atualização baixada: versão ${manifest.version} pronta para instalar.${manifest.notes ? ` ${manifest.notes}` : ''}` });
  } catch (err) {
    console.log('[update] verificação falhou:', err && err.message);
    return updateErrorState(err);
  }
}
// Script auxiliar (PowerShell) que espera este processo fechar, troca o
// app.asar com backup e relança o app. Caminhos vão por variáveis de
// ambiente para não precisar escapar aspas no script gerado.
function applyPendingUpdate() {
  if (!pendingUpdate || updateState.status !== 'downloaded') return updateState;
  const targetAsar = path.join(process.resourcesPath || '', 'app.asar');
  if (!isWin || !process.resourcesPath || !fs.existsSync(targetAsar)) {
    return setUpdateState({ status: 'error',
      message: 'Não foi possível aplicar a atualização nesta instalação.' });
  }
  // Confere o hash de novo na hora de aplicar (arquivo pode ter mudado).
  try {
    if (!verifySha256(fs.readFileSync(pendingUpdate.asarPath), pendingUpdate.sha256)) {
      console.log('[update] hash não confere na aplicação; atualização descartada.');
      pendingUpdate = null;
      return updateErrorState(updateError('hash não confere'));
    }
  } catch (err) {
    console.log('[update] não foi possível reler o pacote baixado:', err && err.message);
    return updateErrorState(err);
  }
  const dir = path.join(app.getPath('userData'), 'updates');
  const scriptPath = path.join(dir, 'apply-update.ps1');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'try { Wait-Process -Id ([int]$env:LUME_UPDATE_PID) -Timeout 60 -ErrorAction SilentlyContinue } catch {}',
    'Start-Sleep -Milliseconds 500',
    '$target = $env:LUME_UPDATE_TARGET',
    '$source = $env:LUME_UPDATE_SOURCE',
    '$backup = "$target.bak"',
    '$ok = $false',
    'for ($i = 0; $i -lt 20 -and -not $ok; $i++) {',
    '  try {',
    '    Copy-Item -LiteralPath $target -Destination $backup -Force',
    '    Copy-Item -LiteralPath $source -Destination $target -Force',
    '    $ok = $true',
    '  } catch { Start-Sleep -Milliseconds 500 }',
    '}',
    'if (-not $ok) {',
    '  try { if (Test-Path -LiteralPath $backup) { Copy-Item -LiteralPath $backup -Destination $target -Force } } catch {}',
    '}',
    'Start-Process -FilePath $env:LUME_UPDATE_EXE',
    '',
  ].join('\r\n');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(scriptPath, script, 'utf8');
    const child = spawn('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
      { detached: true, stdio: 'ignore', windowsHide: true,
        env: { ...process.env,
          LUME_UPDATE_PID: String(process.pid),
          LUME_UPDATE_TARGET: targetAsar,
          LUME_UPDATE_SOURCE: pendingUpdate.asarPath,
          LUME_UPDATE_EXE: process.execPath } });
    child.unref();
  } catch (err) {
    console.log('[update] não foi possível iniciar o aplicador:', err && err.message);
    return updateErrorState(err);
  }
  const result = setUpdateState({ message: 'Instalando a atualização e reiniciando…' });
  setTimeout(() => app.quit(), 300);
  return result;
}

// ---------- Detecção ----------
function steamRootFromRegistry() {
  return new Promise(resolve => {
    if (!isWin) return resolve(null);
    execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const m = String(stdout).match(/SteamPath\s+REG_SZ\s+(.+)/i);
      resolve(m ? m[1].trim().replace(/\//g, '\\') : null);
    });
  });
}
function regQuery(key, value) {
  return new Promise(resolve => {
    if (!isWin) return resolve(null);
    execFile('reg', ['query', key, '/v', value], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const m = String(stdout).match(new RegExp(`${value}\\s+REG_(?:SZ|EXPAND_SZ)\\s+(.+)`, 'i'));
      resolve(m ? m[1].trim().replace(/\//g, '\\') : null);
    });
  });
}
async function epicRegistryValues() {
  const appDataPath = await regQuery('HKLM\\SOFTWARE\\WOW6432Node\\Epic Games\\EpicGamesLauncher', 'AppDataPath')
    || await regQuery('HKLM\\SOFTWARE\\Epic Games\\EpicGamesLauncher', 'AppDataPath');
  return { appDataPath, launcherPath: null };
}
// Nome/arte reais para jogos Steam cujo manifesto traz "appid_XXXX":
// API pública da loja (sem chave), com cache local para não repetir.
async function enrichSteamNames(list) {
  const pending = list.filter(g => g.source === 'steam' && g.needsName);
  for (const g of pending) {
    const cached = store.steamMeta[g.appid];
    if (cached && cached.name) { g.name = cached.name; if (cached.header) g.header = cached.header; continue; }
    if (cached && cached.failedAt && Date.now() - cached.failedAt < 7 * 24 * 3600 * 1000) continue;
    try {
      const url = `https://store.steampowered.com/api/appdetails?appids=${g.appid}&filters=basic&cc=br&l=portuguese`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const json = res.ok ? await res.json() : null;
      const data = json && json[g.appid] && json[g.appid].success ? json[g.appid].data : null;
      if (data && data.name) {
        g.name = data.name;
        if (data.header_image) g.header = data.header_image;
        store.steamMeta[g.appid] = { name: data.name, header: data.header_image || '', at: Date.now() };
      } else {
        store.steamMeta[g.appid] = { failedAt: Date.now() };
      }
    } catch { store.steamMeta[g.appid] = { failedAt: Date.now() }; }
  }
  if (pending.length) saveStore();
}
async function scanGames() {
  const found = [];
  if (isWin) {
    const roots = new Set();
    const reg = await steamRootFromRegistry();
    if (reg) roots.add(reg);
    for (const p of ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam']) roots.add(p);
    const libraries = new Set();
    for (const root of roots) {
      libraries.add(root);
      try {
        const vdf = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
        for (const lib of parseLibraryFolders(vdf)) libraries.add(lib);
      } catch {}
    }
    for (const lib of libraries) found.push(...scanSteamLibrary(lib));
    found.push(...scanEpic(process.env, await epicRegistryValues()));
    await enrichSteamNames(found);
  }
  const byId = new Map();
  for (const g of [...found, ...store.manualGames]) if (!byId.has(g.id)) byId.set(g.id, g);
  games = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return games;
}
function publicState() {
  const playtime = {};
  for (const s of store.sessions) if (s.durationSeconds) playtime[s.gameId] = (playtime[s.gameId] || 0) + s.durationSeconds;
  return {
    games: games.map(g => ({
      ...g,
      favorite: store.favorites.includes(g.id),
      todos: store.todos[g.id] || [],
      playtimeSeconds: playtime[g.id] || 0,
      lastSession: [...store.sessions].reverse().find(s => s.gameId === g.id) || null,
      lastFps: store.lastFps[g.id] || null,
      achievements: store.achievements[g.id] || null,
    })),
    settings: { steamId: store.settings.steamId || '', hasSteamApiKey: Boolean(store.settings.steamApiKey) },
    activeGameId: activeSession ? activeSession.gameId : null,
    platform: process.platform,
  };
}

// ---------- Sessão / processos / PresentMon ----------
function listProcesses() {
  return new Promise(resolve => {
    if (!isWin) return resolve([]);
    const ps = "Get-CimInstance Win32_Process | Select-Object ProcessId,Name,ExecutablePath | ConvertTo-Json -Compress";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve([]);
      try { const v = JSON.parse(stdout); resolve(Array.isArray(v) ? v : [v]); } catch { resolve([]); }
    });
  });
}
function presentMonPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'presentmon', 'PresentMon.exe'),
    path.join(__dirname, '..', 'vendor', 'presentmon', 'PresentMon.exe'),
  ];
  return candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } }) || null;
}
function sendOverlay() {
  overlayData.visible = Boolean(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible());
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('overlay:data', overlayData);
}
function rollingFps(frames) {
  const recent = frames.slice(-120);
  if (recent.length < 10) return null;
  const mean = recent.reduce((a, f) => a + f.ms, 0) / recent.length;
  return { fps: Math.round(1000 / mean), frameMs: Math.round(mean * 10) / 10 };
}
function startPresentMon(session) {
  const exe = presentMonPath();
  if (!exe || !session.pid) {
    overlayData.status = 'Medição indisponível: PresentMon não encontrado no pacote.';
    session.fpsError = overlayData.status; sendOverlay(); return;
  }
  const args = ['--process_id', String(session.pid), '--output_stdout', '--terminate_on_proc_exit', '--no_console_stats'];
  let child;
  try { child = spawn(exe, args, { windowsHide: true }); }
  catch (e) { session.fpsError = `Não foi possível iniciar o PresentMon: ${e.message}`; return; }
  session.presentmon = child;
  let buffer = '', header = null;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/); buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      if (!header) { header = line; continue; }
      const { frames } = parsePresentMonCsv(`${header}\n${line}`);
      if (frames.length) session.frames.push(frames[0]);
    }
    const r = rollingFps(session.frames);
    if (r) { overlayData.fps = r.fps; overlayData.frameMs = r.frameMs; overlayData.status = 'Medindo com PresentMon (ETW, sem injeção no jogo).'; }
    sendOverlay();
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += d; });
  child.on('error', e => { session.fpsError = `PresentMon falhou: ${e.message}`; });
  child.on('exit', code => {
    if (session.frames.length < 30 && !session.fpsError) {
      session.fpsError = code === 0
        ? 'PresentMon encerrou sem capturar quadros suficientes (jogo pode ter fechado rápido ou usado tela cheia exclusiva).'
        : `PresentMon encerrou com código ${code}. Ele pode precisar de permissão de administrador para ler eventos ETW. ${stderr.slice(0, 300)}`;
      overlayData.status = 'Medição indisponível nesta sessão. Veja o resumo no launcher.';
      overlayData.fps = null; overlayData.frameMs = null; sendOverlay();
    }
  });
}
async function pollSession() {
  const session = activeSession;
  if (!session) return;
  const procs = await listProcesses();
  if (activeSession !== session) return;
  let match = null;
  if (session.pid) match = procs.find(p => Number(p.ProcessId) === session.pid);
  if (!match && session.installLocation) {
    const prefix = session.installLocation.toLowerCase();
    match = procs.find(p => p.ExecutablePath && p.ExecutablePath.toLowerCase().startsWith(prefix)
      && !/crash|report|helper|launcher|setup|unins/i.test(p.Name || ''));
  }
  if (match && !session.foundAt) {
    session.foundAt = Date.now(); session.pid = Number(match.ProcessId); session.processName = match.Name;
    overlayData.status = 'Jogo detectado. Iniciando medição de FPS…'; sendOverlay();
    startPresentMon(session);
  } else if (!match && session.foundAt) {
    finishSession(true);
  } else if (!match && !session.foundAt && Date.now() - session.startedAt > 180000) {
    session.fpsError = 'Não foi possível localizar o processo do jogo para monitorar (ele pode ter aberto por outra loja/conta ou fechado antes).';
    finishSession(false);
  }
}
function finishSession(monitored) {
  const session = activeSession;
  if (!session) return;
  activeSession = null;
  if (session.pollTimer) clearInterval(session.pollTimer);
  if (session.presentmon && !session.presentmon.killed) { try { session.presentmon.kill(); } catch {} }
  const endedAt = Date.now();
  const summary = summarizeFrames(session.frames);
  const record = {
    gameId: session.gameId, startedAt: new Date(session.startedAt).toISOString(), endedAt: new Date(endedAt).toISOString(),
    durationSeconds: monitored && session.foundAt ? Math.max(0, Math.round((endedAt - session.startedAt) / 1000)) : null,
    monitored: Boolean(monitored && session.foundAt),
    fps: summary, fpsError: summary ? null : (session.fpsError || 'Medição indisponível nesta sessão.'),
    tips: performanceTips(summary),
  };
  store.sessions.push(record);
  if (store.sessions.length > 500) store.sessions = store.sessions.slice(-500);
  store.lastFps[session.gameId] = { ...record.fps, error: record.fpsError, tips: record.tips, at: record.endedAt, hasData: Boolean(summary) };
  saveStore();
  overlayData = { visible: overlayData.visible, gameName: '', fps: null, frameMs: null, startedAt: null,
    status: summary ? `Última sessão: média ${summary.avgFps} FPS · 1% low ${summary.onePercentLowFps} FPS.` : 'Sessão encerrada sem medição de FPS. Veja o motivo no launcher.' };
  sendOverlay(); notify();
}
function beginSession(game, knownPid) {
  if (activeSession) finishSession(Boolean(activeSession.foundAt));
  activeSession = { gameId: game.id, installLocation: game.installLocation || '', startedAt: Date.now(),
    pid: knownPid || null, processName: '', frames: [], presentmon: null, foundAt: knownPid ? Date.now() : null, fpsError: null, pollTimer: null };
  overlayData = { visible: overlayData.visible, gameName: game.name, fps: null, frameMs: null, startedAt: activeSession.startedAt,
    status: knownPid ? 'Iniciando medição de FPS…' : 'Aguardando o processo do jogo aparecer…' };
  sendOverlay(); notify();
  if (knownPid) startPresentMon(activeSession);
  activeSession.pollTimer = setInterval(pollSession, 8000);
  setTimeout(pollSession, 4000);
}

// ---------- Janelas ----------
function createMainWindow() {
  mainWin = new BrowserWindow({ width: 1280, height: 800, minWidth: 760, minHeight: 520, backgroundColor: '#070812',
    title: 'Lume Launcher', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}
function createOverlayWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  overlayWin = new BrowserWindow({ width: 340, height: 150, x: workArea.x + 18, y: workArea.y + 18,
    frame: false, transparent: true, resizable: false, movable: false, focusable: false,
    alwaysOnTop: true, skipTaskbar: true, show: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setIgnoreMouseEvents(true);
  overlayWin.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlayWin.webContents.on('did-finish-load', sendOverlay);
}
function toggleOverlay() {
  if (!overlayWin || overlayWin.isDestroyed()) createOverlayWindow();
  if (overlayWin.isVisible()) overlayWin.hide(); else { overlayWin.showInactive(); sendOverlay(); }
  overlayData.visible = overlayWin.isVisible(); sendOverlay();
  return overlayData.visible;
}

// ---------- IPC ----------
ipcMain.handle('state:get', () => publicState());
ipcMain.handle('update:get', () => updateState);
ipcMain.handle('update:check', () => checkForUpdates());
ipcMain.handle('update:install', () => applyPendingUpdate());
ipcMain.handle('games:rescan', async () => { await scanGames(); return publicState(); });
ipcMain.handle('overlay:toggle', () => toggleOverlay());
ipcMain.handle('game:favorite', (_e, id) => {
  store.favorites = store.favorites.includes(id) ? store.favorites.filter(f => f !== id) : [...store.favorites, id];
  saveStore(); return publicState();
});
ipcMain.handle('game:todos', (_e, id, todos) => {
  store.todos[id] = (Array.isArray(todos) ? todos : []).slice(0, 100)
    .map(t => ({ text: String(t.text || '').slice(0, 200), done: Boolean(t.done) })).filter(t => t.text);
  saveStore(); return publicState();
});
ipcMain.handle('game:add-manual', async () => {
  const res = await dialog.showOpenDialog(mainWin, { title: 'Escolha o executável do jogo',
    filters: [{ name: 'Executável do Windows', extensions: ['exe'] }], properties: ['openFile'] });
  if (res.canceled || !res.filePaths[0]) return publicState();
  const exe = res.filePaths[0];
  const name = path.basename(exe, path.extname(exe)).replace(/[-_]+/g, ' ').trim() || 'Jogo manual';
  const id = `manual:${exe.toLowerCase()}`;
  if (!store.manualGames.some(g => g.id === id)) {
    store.manualGames.push({ id, source: 'manual', appid: '', name, executable: exe,
      installLocation: path.dirname(exe), launchUri: '', cover: '', header: '', hero: '' });
    saveStore();
  }
  await scanGames(); return publicState();
});
ipcMain.handle('game:remove-manual', async (_e, id) => {
  store.manualGames = store.manualGames.filter(g => g.id !== id); saveStore();
  await scanGames(); return publicState();
});
ipcMain.handle('settings:save', (_e, s) => {
  if (s && typeof s.steamId === 'string') store.settings.steamId = s.steamId.trim();
  if (s && typeof s.steamApiKey === 'string' && s.steamApiKey.trim()) store.settings.steamApiKey = s.steamApiKey.trim();
  if (s && s.clearSteamApiKey) store.settings.steamApiKey = '';
  saveStore(); return publicState();
});
ipcMain.handle('game:launch', async (_e, id) => {
  const game = games.find(g => g.id === id);
  if (!game) throw new Error('Jogo não encontrado. Atualize a biblioteca.');
  if (game.source === 'manual') {
    const child = spawn(game.executable, [], { cwd: path.dirname(game.executable), detached: false, windowsHide: false });
    beginSession(game, child.pid);
    child.on('exit', () => { if (activeSession && activeSession.gameId === game.id) finishSession(true); });
  } else if (game.launchUri) {
    await shell.openExternal(game.launchUri);
    beginSession(game, null);
  } else if (game.executable) {
    const child = spawn(game.executable, [], { cwd: path.dirname(game.executable), windowsHide: false });
    beginSession(game, child.pid);
    child.on('exit', () => { if (activeSession && activeSession.gameId === game.id) finishSession(true); });
  } else throw new Error('Não há forma de abrir este jogo.');
  if (mainWin) mainWin.minimize();
  return publicState();
});
ipcMain.handle('game:achievements', async (_e, id) => {
  const game = games.find(g => g.id === id);
  if (!game || game.source !== 'steam') return { error: 'Conquistas automáticas nesta versão são só para jogos da Steam. Na Epic, a API pública não expõe suas conquistas.' };
  const { steamApiKey, steamId } = store.settings;
  if (!steamApiKey || !steamId) return { error: 'Informe sua chave da Steam Web API e seu SteamID64 nas configurações (perfil precisa estar público). Nunca informe sua senha.' };
  const base = 'https://api.steampowered.com';
  const playerUrl = `${base}/ISteamUserStats/GetPlayerAchievements/v0001/?appid=${game.appid}&key=${encodeURIComponent(steamApiKey)}&steamid=${encodeURIComponent(steamId)}&l=portuguese`;
  const schemaUrl = `${base}/ISteamUserStats/GetSchemaForGame/v2/?appid=${game.appid}&key=${encodeURIComponent(steamApiKey)}&l=portuguese`;
  const [playerRes, schemaRes] = await Promise.all([fetch(playerUrl), fetch(schemaUrl)]);
  if (!playerRes.ok) return { error: `Steam respondeu ${playerRes.status}. Confira chave, SteamID64 e privacidade do perfil.` };
  const player = await playerRes.json();
  const schema = schemaRes.ok ? await schemaRes.json() : {};
  const defs = new Map(((schema.game || {}).availableGameStats || {}).achievements?.map(a => [a.name, a]) || []);
  const list = ((player.playerstats || {}).achievements || []).map(a => {
    const d = defs.get(a.apiname) || {};
    return { name: d.displayName || a.name || a.apiname, description: d.description || a.description || '',
      achieved: a.achieved === 1, unlockTime: a.unlocktime || null, icon: d.icon || '', iconGray: d.icongray || '' };
  });
  const result = { total: list.length, unlocked: list.filter(a => a.achieved).length, list, at: new Date().toISOString() };
  store.achievements[id] = result; saveStore(); notify();
  return result;
});

app.whenReady().then(async () => {
  loadStore();
  await scanGames();
  createMainWindow();
  createOverlayWindow();
  if (app.isPackaged) setTimeout(() => { checkForUpdates(); }, 3000);
  const ok = globalShortcut.register('F9', toggleOverlay);
  if (!ok) overlayData.status = 'Não foi possível registrar o atalho global F9 (outro app pode estar usando). Use o botão Overlay no launcher.';
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
