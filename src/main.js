const { app, BrowserWindow, ipcMain, dialog, shell, globalShortcut, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { parseLibraryFolders, scanSteamLibrary, scanEpicManifests } = require('./lib/games');
const { parsePresentMonCsv, summarizeFrames, performanceTips } = require('./lib/fps');

const isWin = process.platform === 'win32';
let mainWin = null, overlayWin = null;
let games = [];
let activeSession = null; // {gameId, startedAt, pid, processName, presentmon, frames[], pollTimer, foundAt, csvPath}
let overlayData = { visible: false, gameName: '', fps: null, frameMs: null, status: 'Nenhum jogo em sessão. Abra um jogo pelo launcher.', startedAt: null };

const dataPath = () => path.join(app.getPath('userData'), 'lume-launcher-data.json');
let store = { favorites: [], todos: {}, manualGames: [], sessions: [], lastFps: {}, achievements: {}, settings: { steamApiKey: '', steamId: '' } };
function loadStore() {
  try { store = { ...store, ...JSON.parse(fs.readFileSync(dataPath(), 'utf8')) }; } catch {}
}
function saveStore() {
  try { fs.mkdirSync(path.dirname(dataPath()), { recursive: true }); fs.writeFileSync(dataPath(), JSON.stringify(store, null, 2)); } catch {}
}
function notify() { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('state:updated'); }

// ---------- Atualização automática (GitHub Releases) ----------
// Só no app empacotado/instalado. Em dev (npm start) e no pacote portátil
// antigo, nada é verificado. Erros de rede são silenciosos: só log + estado
// discreto na tela de configurações, nunca travam o launcher.
let autoUpdater = null;
let updateState = {
  status: app.isPackaged ? 'idle' : 'dev', // idle|checking|available|downloading|downloaded|not-available|error|dev
  currentVersion: app.getVersion(),
  availableVersion: null,
  percent: null,
  message: app.isPackaged ? '' : 'Atualização automática só funciona na versão instalada.',
};
function setUpdateState(patch) {
  updateState = { ...updateState, ...patch, currentVersion: app.getVersion() };
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('update:status', updateState);
  return updateState;
}
function setupAutoUpdater() {
  if (!app.isPackaged) return;
  try { ({ autoUpdater } = require('electron-updater')); }
  catch (e) { console.log('[update] electron-updater indisponível:', e.message); return; }
  autoUpdater.autoDownload = true;          // baixa em segundo plano
  autoUpdater.autoInstallOnAppQuit = true; // se fechar sem clicar, instala ao sair
  autoUpdater.on('checking-for-update', () =>
    setUpdateState({ status: 'checking', message: 'Verificando atualizações…' }));
  autoUpdater.on('update-available', info =>
    setUpdateState({ status: 'available', availableVersion: info.version, percent: 0,
      message: `Atualização disponível: versão ${info.version}. Baixando em segundo plano…` }));
  autoUpdater.on('download-progress', p =>
    setUpdateState({ status: 'downloading', percent: Math.round(p.percent),
      message: `Baixando atualização… ${Math.round(p.percent)}%` }));
  autoUpdater.on('update-downloaded', info =>
    setUpdateState({ status: 'downloaded', availableVersion: info.version, percent: 100,
      message: `Atualização baixada: versão ${info.version} pronta para instalar.` }));
  autoUpdater.on('update-not-available', () =>
    setUpdateState({ status: 'not-available', availableVersion: null, percent: null,
      message: 'Você já está na versão mais recente.' }));
  autoUpdater.on('error', err => {
    console.log('[update] erro ao verificar/baixar atualização:', err && err.message);
    setUpdateState({ status: 'error', percent: null,
      message: 'Não foi possível verificar atualizações agora. Tente de novo mais tarde.' });
  });
}
async function checkForUpdates() {
  if (!app.isPackaged) return setUpdateState({ status: 'dev' });
  if (!autoUpdater) setupAutoUpdater();
  if (!autoUpdater) return setUpdateState({ status: 'error',
    message: 'Atualizador indisponível nesta instalação.' });
  if (['checking', 'downloading', 'downloaded'].includes(updateState.status)) return updateState;
  try { await autoUpdater.checkForUpdates(); }
  catch (err) { // o evento 'error' já registrou; aqui é só não propagar
    console.log('[update] checkForUpdates falhou:', err && err.message);
  }
  return updateState;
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
    const epicDir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
    found.push(...scanEpicManifests(epicDir));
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
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false } });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}
function createOverlayWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  overlayWin = new BrowserWindow({ width: 340, height: 150, x: workArea.x + 18, y: workArea.y + 18,
    frame: false, transparent: true, resizable: false, movable: false, focusable: false,
    alwaysOnTop: true, skipTaskbar: true, show: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false } });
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
ipcMain.handle('update:install', () => {
  if (autoUpdater && updateState.status === 'downloaded') {
    // Fecha o launcher, instala a versão baixada e reabre já atualizado.
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
    return { ...updateState, message: 'Instalando a atualização e reiniciando…' };
  }
  return updateState;
});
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
  setupAutoUpdater();
  if (app.isPackaged) setTimeout(() => { checkForUpdates(); }, 3000);
  const ok = globalShortcut.register('F9', toggleOverlay);
  if (!ok) overlayData.status = 'Não foi possível registrar o atalho global F9 (outro app pode estar usando). Use o botão Overlay no launcher.';
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
