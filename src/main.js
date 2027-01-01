const { app, BrowserWindow, ipcMain, dialog, shell, globalShortcut, screen, net, safeStorage, session, Tray, Menu, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn, execFile, execFileSync } = require('child_process');
const { parseLibraryFolders, scanSteamLibrary, scanEpic, steamCoverUrls,
  mergeArtCacheEntry, artCacheState, invalidateFailedArtCache,
  createArtRetryTracker, parseSteamAppDetails, isUselessSteamName,
  steamArtFromCache } = require('./lib/games');
const { parsePresentMonCsv, summarizeFrames, performanceTips,
  createFpsCaptureController, buildPresentMonCommand,
  classifyPresentMonError } = require('./lib/fps');
const { groupDlcs, SETTINGS_DEFAULTS, normalizeSettings } = require('./lib/library');
const { createChildRegistry } = require('./lib/children');
const A = require('./lib/accounts');
const H = require('./lib/achievements');
const S = require('./lib/scan');
const Art = require('./lib/art');
const { parseTasklistCsv, snapshotPids, createSessionController,
  describeSessionState, buildProcessListCommand,
  parseProcessListOutput } = require('./lib/session');
// F9/overlay: observador de tecla (PowerShell + GetAsyncKeyState) como
// caminho alternativo ao globalShortcut, gate de dedupe entre as fontes
// e trava "overlay só com sessão ativa" — lógica pura em lib/f9watcher.
const { createF9LineBuffer, createF9ToggleGate, canOpenOverlay,
  shouldRunF9Watcher, shouldAutoShowOverlay, decideF9Toggle, buildF9WatcherCommand,
  createF9WatcherSupervisor } = require('./lib/f9watcher');
const os = require('os');
const isWin = process.platform === 'win32';
let mainWin = null, overlayWin = null, tray = null;
let quitting = false;
let games = [];
let activeSession = null; // {gameId, startedAt, pid, processName, presentmon, frames[], pollTimer, foundAt, csvPath}
let overlayData = { visible: false, gameName: '', fps: null, frameMs: null, status: 'Nenhum jogo em sessão. Abra um jogo pelo launcher.', startedAt: null };

const dataPath = () => path.join(app.getPath('userData'), 'lume-launcher-data.json');
let store = { favorites: [], manualGames: [], sessions: [], achievements: {},
  steamMeta: {}, settings: { ...SETTINGS_DEFAULTS }, lastPlayedId: null,
  fpsPermission: { needed: false, message: '' },
  removedGames: [], customCovers: {}, scanGames: [], artCache: {}, schemaCache: {}, localAch: {},
  gameFolders: [], // pastas de jogos escolhidas pelo usuário (varridas sempre)
  accountGames: { steam: [], epic: [] }, epicCatalog: {}, epicAuth: '',
  accounts: { steam: { connected: false, steamId: '', personaName: '', lastSync: null, error: '' },
    epic: { connected: false, displayName: '', accountId: '', lastSync: null, error: '' } } };
function loadStore() {
  try {
    const saved = JSON.parse(fs.readFileSync(dataPath(), 'utf8'));
    store = { ...store, ...saved,
      settings: { ...SETTINGS_DEFAULTS, ...(saved.settings || {}) },
      accountGames: { ...store.accountGames, ...(saved.accountGames || {}) },
      accounts: { steam: { ...store.accounts.steam, ...((saved.accounts || {}).steam || {}) },
        epic: { ...store.accounts.epic, ...((saved.accounts || {}).epic || {}) } } };
    // Higiene: chave/ID antigos da Steam Web API não são mais usados
    // (login é só clicar e entrar na página oficial) — apaga do disco.
    if (store.settings && ('steamApiKey' in store.settings || 'steamId' in store.settings)) {
      delete store.settings.steamApiKey;
      delete store.settings.steamId;
      saveStore();
    }
    if (!store.fpsPermission || typeof store.fpsPermission !== 'object') {
      store.fpsPermission = { needed: false, message: '' };
    }
    // Pastas de jogos do usuário: só strings, sem duplicar.
    store.gameFolders = [...new Set((Array.isArray(store.gameFolders)
      ? store.gameFolders : []).filter(p => typeof p === 'string' && p.trim())
      .map(p => p.trim()))];
    // Higiene v0.4.7: ferramenta que entrou como jogo (audio-studio-mcp)
    // sai já na carga, e nome grudado de jogo de fora é limpo
    // (MoonSweepers -> Moon Sweepers) sem esperar o rescan.
    const beforeScan = (store.scanGames || []).length;
    store.scanGames = (store.scanGames || [])
      .filter(g => g && !isToolGame(g)).map(cleanOutsideName);
    if (store.scanGames.length !== beforeScan) saveStore();
  } catch {}
}
let localGames = []; // instalados Steam/Epic (varredura local)
// Diagnóstico interno do F9/overlay (estado via IPC existente; sem UI
// própria). watcher* = observador PowerShell da sessão atual.
let overlayHotkey = { registered: false, error: '', lastF9At: null, lastToggleAt: null, visible: false,
  lastF9Source: '', watcherRunning: false, watcherReady: false, watcherError: '', lastWatcherAt: null };
const f9Gate = createF9ToggleGate({ windowMs: 500 });
const f9Supervisor = createF9WatcherSupervisor();
// Teto de tentativas de arte por sessão do app (cache de falha é
// invalidado a cada atualização de biblioteca; isto evita martelar a
// loja dentro da mesma abertura).
const artTracker = createArtRetryTracker(3);
let f9Watcher = null; // { child, session, stopping } — só durante a sessão
let accountSyncing = { steam: false, epic: false };
const getSettings = () => normalizeSettings(store.settings);
function saveStore() {
  try { fs.mkdirSync(path.dirname(dataPath()), { recursive: true }); fs.writeFileSync(dataPath(), JSON.stringify(store, null, 2)); } catch {}
}
let notifyTimer = null;
function notify() {
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('state:updated');
  }, 120);
  if (notifyTimer.unref) notifyTimer.unref();
}
function commit() { rebuildGames(); saveStore(); notify(); }
const { track: trackChild, killTree: killChildTree, killAll: killAllChildren } =
  createChildRegistry({ isWin, execFileSync });
// Encerramento de verdade, um caminho só (fechar janela sem tray, Sair
// da tray, before-quit, atualização): encerra sessão/overlay/F9, mata
// ajudantes, destrói a tray e salva. Idempotente. A tray NUNCA segura o
// app depois do Sair: shutdownApp destrói a tray e o quit segue.
function shutdownApp() {
  if (quitting) return;
  quitting = true;
  try { if (activeSession) finishSession('ended'); } catch {}
  try { stopF9Watcher(); } catch {}
  killAllChildren();
  try { globalShortcut.unregisterAll(); } catch {}
  if (tray) { try { tray.destroy(); } catch {} tray = null; }
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy();
  saveStore();
}

// Chave única do cache de arte pelo nome LIMPO: "MoonSweepers" e
// "Moon Sweepers" são o mesmo jogo e a mesma entrada (antes cada grafia
// tinha seu cache e a busca boa de uma não servia para a outra).
const artKeyFor = name => Art.artCacheKey(name);
function getArtCache(name) {
  const key = artKeyFor(name);
  if (store.artCache[key]) return store.artCache[key];
  // Chaves legadas (nome cru normalizado / sem espaços) ainda valem.
  const legacy = [S.normalizeName(name),
    S.normalizeName(name).replace(/ /g, ''),
    S.normalizeName(S.cleanGameFolderName(name)).replace(/ /g, '')];
  for (const k of legacy) if (k && store.artCache[k]) return store.artCache[k];
  return undefined;
}
function setArtCache(name, entry) {
  const key = artKeyFor(name);
  store.artCache[key] = entry;
  for (const k of [S.normalizeName(name),
    S.normalizeName(name).replace(/ /g, '')]) {
    if (k && k !== key) delete store.artCache[k];
  }
}
// Ferramenta dev/áudio que entrou como "jogo" (audio-studio-mcp) nunca
// aparece, mesmo antes do primeiro rescan substituir os resultados.
function isToolGame(g) {
  if (!g || (g.source !== 'scan' && g.source !== 'manual')) return false;
  return S.isNotGameName(g.name)
    || Boolean(g.executable && S.isNotGameName(path.win32.basename(g.executable, '.exe')));
}
// Nome de exibição limpo p/ jogo de fora: MoonSweepers -> Moon Sweepers.
function cleanOutsideName(g) {
  if (!g || (g.source !== 'scan' && g.source !== 'manual')) return g;
  if (g.name && !/\s/.test(g.name)) {
    const clean = S.cleanGameFolderName(g.name);
    if (clean && clean !== g.name) return { ...g, name: clean };
  }
  return g;
}

// ---------- Atualização automática (manifesto no repositório) ----------
// Atualizador próprio, sem instalador: lê o update.json no repositório,
// baixa o app.asar novo em base64 (poucos KB), confere o SHA-256 e só
// então oferece "Atualizar e reiniciar". O payload baixado fica em
// userData/updates como app-<versão>.bin (nunca .asar: o Electron
// intercepta fs em .asar e lança "Invalid package"). A troca do
// resources/app.asar é feita por um script auxiliar desacoplado que
// espera o app fechar, faz
// backup (.bak), substitui, relança o app e restaura o backup se falhar.
// Só no app empacotado; em dev (npm start) nada é verificado. O download
// usa a pilha de rede do Chromium (net.fetch) com reserva no fetch do
// Node e três espelhos (raw, jsDelivr, API do GitHub). Erros mostram um
// código curto nas configurações para facilitar o diagnóstico.
const {
  manifestMirrorUrls, packageMirrorUrls, describeUpdateError, updateError,
  validateManifest, evaluateManifest, verifySha256,
  payloadFileName, isStalePayloadFileName,
  buildApplyBatchScript, parseUpdateResult, startupUpdateMessage,
} = require('./lib/updater');
// original-fs ignora a interceptação .asar do Electron. Só é usado para
// apagar payloads antigos app-*.asar e conferir o resources/app.asar;
// o payload novo nunca tem extensão .asar (ver payloadFileName).
let originalFs = null;
try { originalFs = require('original-fs'); } catch { originalFs = null; }
const updatesDir = () => path.join(app.getPath('userData'), 'updates');
// Limpa payloads antigos quebrados (app-*.asar de versões anteriores,
// que o fs comum do Electron nem consegue manipular). Só mexe dentro
// de userData/updates e só nesses arquivos; dados do usuário ficam.
function cleanupStaleUpdatePayloads() {
  const dir = updatesDir();
  const fsys = originalFs || fs;
  let names = [];
  try { names = fsys.readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!isStalePayloadFileName(name)) continue;
    try { fsys.unlinkSync(path.join(dir, name)); }
    catch (err) { console.log('[update] não foi possível limpar payload antigo:', name, err && err.code); }
  }
}
let updateState = {
  status: app.isPackaged ? 'idle' : 'dev', // idle|checking|available|downloading|downloaded|not-available|error|dev
  currentVersion: app.getVersion(),
  availableVersion: null,
  percent: null,
  notes: '',
  message: app.isPackaged ? '' : 'Atualização automática só funciona na versão empacotada.',
  // Resultado da última tentativa de atualização (lido na abertura a
  // partir do que o aplicador gravou); aparece nas configurações.
  lastResultMessage: '',
};
// Arquivos do aplicador de atualização, todos em userData/updates:
// o .cmd desacoplado, o log, o resultado, o marcador de início e a
// pendência registrada antes de fechar (para detectar aplicador que
// não concluiu).
const updateFile = name => path.join(updatesDir(), name);
function appendUpdateLog(line) {
  try {
    fs.mkdirSync(updatesDir(), { recursive: true });
    fs.appendFileSync(updateFile('update-log.txt'),
      `[${new Date().toISOString()}] ${line}\r\n`, 'utf8');
  } catch {}
}
// Na abertura: lê o resultado/pendência da última atualização, mostra
// nas configurações o que aconteceu e limpa os registros (o log fica).
function readStartupUpdateResult() {
  let result = null;
  let pending = null;
  try { result = parseUpdateResult(fs.readFileSync(updateFile('update-result.json'), 'utf8')); } catch {}
  try { pending = JSON.parse(fs.readFileSync(updateFile('update-pending.json'), 'utf8')); } catch {}
  const message = startupUpdateMessage(result, pending, app.getVersion());
  if (message) {
    setUpdateState({ lastResultMessage: message });
    appendUpdateLog(`abertura na versão ${app.getVersion()}: ${message}`);
  }
  for (const name of ['update-result.json', 'update-pending.json', 'apply-started.marker']) {
    try { fs.unlinkSync(updateFile(name)); } catch {}
  }
}
let pendingUpdate = null; // { version, payloadPath, sha256 } já baixado e conferido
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
async function fetchText(url, headers = {}) {
  // Cache-bust: raw/jsDelivr podem servir cópia em cache por minutos.
  const sep = url.includes('?') ? '&' : '?';
  const res = await httpFetch(`${url}${sep}t=${Date.now()}`, { headers }, 12000);
  if (!res.ok) throw updateError(`HTTP ${res.status}`, `HTTP ${res.status} em ${url}`);
  return res.text();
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
// HTTP genérico (contas/arte): Chromium primeiro, Node como reserva.
async function httpFetch(url, opts = {}, timeoutMs = 15000) {
  const attempts = [];
  if (net && typeof net.fetch === 'function') attempts.push((u, o) => net.fetch(u, o));
  if (typeof fetch === 'function') attempts.push(fetch);
  let lastErr = null;
  for (const fn of attempts) {
    try {
      return await fn(url, { ...opts, signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': `Lume-Launcher/${app.getVersion()}`, ...(opts.headers || {}) } });
    } catch (err) { lastErr = err; }
  }
  throw lastErr || new Error('sem rede');
}
async function fetchJson(url, opts = {}, timeoutMs) {
  const res = await httpFetch(url, opts, timeoutMs);
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, json, text };
}
async function checkForUpdates() {
  cleanupStaleUpdatePayloads();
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
      let buf = Buffer.from(text.replace(/\s+/g, ''), 'base64');
      if (manifest.encoding === 'gzip') buf = require('zlib').gunzipSync(buf);
      if (!buf.length || !verifySha256(buf, manifest.sha256)) {
        throw updateError('hash não confere', 'pacote baixado não confere com o SHA-256 do manifesto');
      }
      return buf;
    }, 'pacote');
    const dir = updatesDir();
    fs.mkdirSync(dir, { recursive: true });
    // Extensão .bin de propósito: gravar como .asar aqui lança
    // "Invalid package" pela interceptação do Electron (bug v0.3.2).
    const payloadPath = path.join(dir, payloadFileName(manifest.version));
    fs.writeFileSync(payloadPath, asar);
    pendingUpdate = { version: manifest.version, payloadPath, sha256: manifest.sha256 };
    return setUpdateState({ status: 'downloaded', availableVersion: manifest.version, percent: 100,
      notes: manifest.notes,
      message: `Atualização baixada: versão ${manifest.version} pronta para instalar.${manifest.notes ? ` ${manifest.notes}` : ''}` });
  } catch (err) {
    console.log('[update] verificação falhou:', err && err.message);
    return updateErrorState(err);
  }
}
// Aplica a atualização baixada: grava o aplicador .cmd desacoplado
// (buildApplyBatchScript em lib/updater.js), lança via `start` para ele
// nascer independente deste processo e SÓ fecha o app depois que o
// aplicador confirma que iniciou (marcador). O aplicador espera este
// processo encerrar, troca o resources/app.asar com backup/rollback,
// relança o executável em todos os caminhos e grava log + resultado em
// userData/updates. Se o aplicador nem iniciar, o app continua aberto e
// avisa — nunca fecha para o nada (bug real da v0.4.1, em que o script
// PowerShell antigo falhava em silêncio e o launcher não reabria).
async function applyPendingUpdate() {
  if (!pendingUpdate || updateState.status !== 'downloaded') return updateState;
  const targetAsar = path.join(process.resourcesPath || '', 'app.asar');
  const targetExists = process.resourcesPath
    && (originalFs || fs).existsSync(targetAsar);
  if (!isWin || !targetExists) {
    return setUpdateState({ status: 'error',
      message: 'Não foi possível aplicar a atualização nesta instalação.' });
  }
  // Confere o hash de novo na hora de aplicar (arquivo pode ter mudado).
  try {
    if (!verifySha256(fs.readFileSync(pendingUpdate.payloadPath), pendingUpdate.sha256)) {
      console.log('[update] hash não confere na aplicação; atualização descartada.');
      pendingUpdate = null;
      return updateErrorState(updateError('hash não confere'));
    }
  } catch (err) {
    console.log('[update] não foi possível reler o pacote baixado:', err && err.message);
    return updateErrorState(err);
  }
  const dir = updatesDir();
  const scriptPath = updateFile('apply-update.cmd');
  const markerPath = updateFile('apply-started.marker');
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const name of ['apply-started.marker', 'update-result.json']) {
      try { fs.unlinkSync(updateFile(name)); } catch {}
    }
    fs.writeFileSync(scriptPath, buildApplyBatchScript(), 'utf8');
    // Pendência registrada antes de fechar: se o aplicador não concluir,
    // a próxima abertura detecta e avisa nas configurações.
    fs.writeFileSync(updateFile('update-pending.json'), JSON.stringify({
      from: app.getVersion(), to: pendingUpdate.version, at: new Date().toISOString(),
    }), 'utf8');
    appendUpdateLog(`aplicação solicitada: de ${app.getVersion()} para ${pendingUpdate.version}`);
    // `start` cria o aplicador como processo independente (não morre
    // junto com o app nem fica preso a job object do processo pai).
    // Caminhos vão por variáveis de ambiente; o único caminho na linha
    // de comando é o do script, entre aspas.
    const child = spawn('cmd.exe',
      ['/d', '/s', '/c', `start "" /min "${scriptPath}"`],
      { detached: true, stdio: 'ignore', windowsHide: true,
        windowsVerbatimArguments: true,
        env: { ...process.env,
          LUME_UPDATE_PID: String(process.pid),
          LUME_UPDATE_TARGET: targetAsar,
          LUME_UPDATE_SOURCE: pendingUpdate.payloadPath,
          LUME_UPDATE_EXE: process.execPath,
          LUME_UPDATE_LOG: updateFile('update-log.txt'),
          LUME_UPDATE_RESULT: updateFile('update-result.json'),
          LUME_UPDATE_MARKER: markerPath,
          LUME_UPDATE_FROM: app.getVersion(),
          LUME_UPDATE_TO: pendingUpdate.version } });
    child.on('error', err => appendUpdateLog(`falha ao lançar o aplicador: ${err && err.message}`));
    child.unref();
  } catch (err) {
    console.log('[update] não foi possível iniciar o aplicador:', err && err.message);
    appendUpdateLog(`falha ao preparar o aplicador: ${err && err.message}`);
    return updateErrorState(err);
  }
  // Espera o aplicador confirmar que iniciou antes de fechar. Sem
  // confirmação, o app fica aberto e explica — fechar para o nada foi
  // exatamente o bug relatado.
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && !fs.existsSync(markerPath)) {
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  if (!fs.existsSync(markerPath)) {
    appendUpdateLog('aplicador não confirmou o início em 8s; app mantido aberto');
    try { fs.unlinkSync(updateFile('update-pending.json')); } catch {}
    return setUpdateState({ status: 'downloaded',
      message: 'Não consegui iniciar o instalador da atualização, então o launcher continua aberto na versão atual. '
        + 'Tente de novo; se repetir, baixe o instalador mais recente.' });
  }
  const result = setUpdateState({ message: 'Instalando a atualização e reiniciando…' });
  saveStore();
  shutdownApp();
  appendUpdateLog('aplicador confirmado; fechando o app para a troca');
  // app.exit garante o encerramento (app.quit pode ser segurado por
  // janelas/handlers); os dados já foram salvos acima.
  setTimeout(() => app.exit(0), 250);
  return result;
}

// ---------- Detecção ----------
function steamRootFromRegistry() {
  return new Promise(resolve => {
    if (!isWin) return resolve(null);
    trackChild(execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const m = String(stdout).match(/SteamPath\s+REG_SZ\s+(.+)/i);
      resolve(m ? m[1].trim().replace(/\//g, '\\') : null);
    }));
  });
}
function regQuery(key, value) {
  return new Promise(resolve => {
    if (!isWin) return resolve(null);
    trackChild(execFile('reg', ['query', key, '/v', value], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const m = String(stdout).match(new RegExp(`${value}\\s+REG_(?:SZ|EXPAND_SZ)\\s+(.+)`, 'i'));
      resolve(m ? m[1].trim().replace(/\//g, '\\') : null);
    }));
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
  const pending = list.filter(g => g.source === 'steam'
    && (g.needsName || g.namePending || isUselessSteamName(g.name, g.appid)));
  let changed = 0;
  const applyMeta = (g, meta) => {
    g.name = meta.name; g.needsName = false; g.namePending = false;
    if (meta.description) g.description = meta.description;
    if (meta.type) { g.type = meta.type; g.isDlc = Boolean(meta.isDlc); g.parentAppid = meta.parentAppid || ''; }
    Object.assign(g, steamCoverUrls(g.appid, { headerImage: meta.header || meta.headerImage,
      capsuleImage: meta.capsuleImage, capsuleImageV5: meta.capsuleImageV5, iconUrl: meta.iconUrl }));
    changed += 1;
  };
  const fetchOne = async g => {
    const cached = store.steamMeta[g.appid];
    if (cached && cached.name && !isUselessSteamName(cached.name, g.appid)) {
      applyMeta(g, cached); return;
    }
    // Falha recente espera 6h (era 7 dias: provisório "eterno"); a
    // sync automática/rescan tenta de novo depois disso.
    if (cached && cached.failedAt && Date.now() - cached.failedAt < 6 * 3600 * 1000) return;
    try {
      const url = `https://store.steampowered.com/api/appdetails?appids=${g.appid}&filters=basic&cc=br&l=portuguese`;
      const { ok, json } = await fetchJson(url, {}, 8000);
      const details = ok ? parseSteamAppDetails(json, g.appid) : null;
      if (details && details.name) {
        store.steamMeta[g.appid] = { name: details.name, type: details.type || '',
          isDlc: Boolean(details.isDlc), parentAppid: details.parentAppid || '',
          header: details.headerImage || '', capsuleImage: details.capsuleImage || '',
          capsuleImageV5: details.capsuleImageV5 || '', iconUrl: details.iconUrl || '',
          description: details.description || '', at: Date.now() };
        applyMeta(g, store.steamMeta[g.appid]);
      } else {
        store.steamMeta[g.appid] = { failedAt: Date.now() };
      }
    } catch { store.steamMeta[g.appid] = { failedAt: Date.now() }; }
  };
  for (let i = 0; i < pending.length; i += 6) {
    await Promise.allSettled(pending.slice(i, i + 6).map(fetchOne));
  }
  if (pending.length) saveStore();
  return changed;
}
let steamRootsList = [];
async function steamRoots() {
  const roots = new Set();
  const reg = await steamRootFromRegistry();
  if (reg) roots.add(reg);
  for (const p of ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam']) roots.add(p);
  steamRootsList = [...roots];
  return steamRootsList;
}
async function scanLocal() {
  const found = [];
  if (isWin) {
    const libraries = new Set();
    for (const root of await steamRoots()) {
      libraries.add(root);
      try {
        const vdf = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
        for (const lib of parseLibraryFolders(vdf)) libraries.add(lib);
      } catch {}
    }
    for (const lib of libraries) found.push(...scanSteamLibrary(lib));
    found.push(...scanEpic(process.env, await epicRegistryValues()));
    await enrichSteamNames(found);
    // Jogo Steam novo (ex.: ZZZ) pode não ter arte no caminho legado:
    // busca pelo nome na loja e guarda a URL com hash no cache. Teto por
    // varredura; cache (acerto ou erro recente) não consome teto.
    // Cache de arte: acerto completo (com URL com hash) vale; falha ou
    // acerto sem hash é retentado a cada atualização de biblioteca
    // (era isso que deixava o ZZZ em placeholder eterno), com teto por
    // varredura e por sessão do app.
    let artBudget = 40;
    const artQueue = [];
    for (const g of found) {
      if ((g.source !== 'steam' && g.source !== 'epic') || !g.name
          || g.namePending) continue;
      const key = artKeyFor(g.name);
      const cached = getArtCache(g.name);
      const state = artCacheState(cached);
      if (!state.shouldRetry || artBudget <= 0 || !artTracker.shouldAttempt(key)) {
        // Cache válido (ou sem orçamento): usa o que já tem como reserva.
        const art = cached && Art.artFromCacheEntry(cached);
        if (art) { const { appid, ...rest } = art; Object.assign(g, rest); }
        continue;
      }
      artBudget -= 1;
      artQueue.push(g);
    }
    for (let i = 0; i < artQueue.length; i += 6) {
      await Promise.allSettled(artQueue.slice(i, i + 6)
        .map(g => findSteamArt(g, { artOnly: true })));
    }
  }
  localGames = found;
  return found;
}
// Mescla instalados (loja > manual > scan) com jogos só da conta;
// horas/arte da conta enriquecem o instalado de mesmo id/nome.
function rebuildGames() {
  const account = [...store.accountGames.steam, ...store.accountGames.epic];
  const enrich = g => {
    const a = account.find(x => x.id === g.id
      || S.normalizeName(x.name) === S.normalizeName(g.name));
    if (!a) return { ...g, installed: g.installed !== false };
    const nameFix = (g.namePending || isUselessSteamName(g.name, g.appid))
      && a.name && !a.namePending && !isUselessSteamName(a.name, a.appid)
      ? { name: a.name, namePending: false, needsName: false } : {};
    return { ...g, ...nameFix, installed: g.installed !== false,
      // appid numérico da conta ajuda conquistas locais de jogo de fora.
      appid: g.appid || (/^\d+$/.test(a.appid || '') ? a.appid : ''),
      accountPlaytimeMinutes: a.accountPlaytimeMinutes ?? g.accountPlaytimeMinutes ?? null,
      cover: g.cover || a.cover, header: g.header || a.header,
      hero: g.hero || a.hero, logo: g.logo || a.logo, capsule: g.capsule || a.capsule,
      icon: g.icon || a.icon, iconCandidates: (g.iconCandidates && g.iconCandidates.length) ? g.iconCandidates : a.iconCandidates,
      coverCandidates: (g.coverCandidates && g.coverCandidates.length) ? g.coverCandidates : a.coverCandidates,
      heroCandidates: (g.heroCandidates && g.heroCandidates.length) ? g.heroCandidates : a.heroCandidates,
      headerCandidates: (g.headerCandidates && g.headerCandidates.length) ? g.headerCandidates : a.headerCandidates,
      logoCandidates: (g.logoCandidates && g.logoCandidates.length) ? g.logoCandidates : a.logoCandidates,
      namespace: g.namespace || a.namespace, catalogItemId: g.catalogItemId || a.catalogItemId,
      lastPlayedUnix: g.lastPlayedUnix || a.lastPlayedUnix || null };
  };
  const manual = store.manualGames.map(g => cleanOutsideName({ ...g, source: 'manual' }))
    .filter(g => !isToolGame(g));
  const scanned = (store.scanGames || []).map(cleanOutsideName)
    .filter(g => !isToolGame(g));
  // Remoção lembrada vale só p/ scan/manual: jogo de conta/loja nunca some
  // da Biblioteca por causa dela.
  const removedForScanManual = (store.removedGames || [])
    .filter(r => /^(scan|manual):/.test(r.id || ''));
  const deduped = S.dedupeGames([
    localGames.map(enrich), manual.map(enrich), scanned.map(enrich), account,
  ], removedForScanManual);
  // DLC de tipo confirmado não é jogo separado: sai da grade e vai para
  // os detalhes do jogo base (dlcs[]). Nome parecido sem confirmação
  // de tipo continua como jogo.
  games = groupDlcs(deduped).games.sort((a, b) =>
    (Number(b.installed) - Number(a.installed)) || a.name.localeCompare(b.name, 'pt-BR'));
  return games;
}
// Conquistas locais (estilo Hydra) de jogos de fora: associa appid pelo
// nome quando a arte já é conhecida, lê os arquivos dos emuladores e
// alimenta o resumo do card. discoverLocalAchievementAppIds limita a
// leitura aos appids que têm arquivo; sem ele, lê direto (throttle 30s).
let lastLocalAchRefresh = 0;
function refreshLocalAchievements(force = false) {
  if (!isWin) return false;
  const now = Date.now();
  if (!force && now - lastLocalAchRefresh < 30000) return false;
  lastLocalAchRefresh = now;
  let discovered = null;
  try { discovered = H.discoverLocalAchievementAppIds(process.env, fs) || {}; }
  catch { discovered = null; }
  const discoveredIds = discovered ? new Set(Object.keys(discovered).map(String)) : null;
  // Conquistas guardadas pelo próprio Hydra (LevelDB no AppData dele),
  // somente leitura, lidas uma vez por refresh.
  let hydraData = null;
  try { hydraData = H.scanHydraAchievements(process.env, fs); } catch { hydraData = null; }
  let changed = false;
  for (const g of [...store.scanGames, ...store.manualGames]) {
    if (!g) continue;
    if (!/^\d+$/.test(g.appid || '')) {
      const cached = getArtCache(g.name);
      if (cached && cached.appid) {
        g.appid = String(cached.appid);
        Object.assign(g, steamArtFromCache(cached) || steamCoverUrls(g.appid));
        changed = true;
      }
    }
    const appid = /^\d+$/.test(g.appid || '') ? String(g.appid) : '';
    if (!appid && !g.installLocation) continue;
    // Appid sem arquivo de emulador conhecido: só olha a pasta do jogo.
    const local = (discoveredIds && appid && !discoveredIds.has(appid)
        && !(hydraData && hydraData.byAppid && hydraData.byAppid[appid]))
      ? H.readLocalAchievements(process.env, '', g.installLocation || '', fs, { hydraData })
      : H.readLocalAchievements(process.env, appid, g.installLocation || '', fs, { hydraData });
    if (local.appid && !appid) { g.appid = String(local.appid); changed = true; }
    if (local.list.length) {
      // Total REAL só vem do schema completo (defs públicas). Arquivo
      // local lista só as desbloqueadas — tratar isso como total era o
      // bug do "13/13". Sem schema: total null, UI mostra só desbloqueadas.
      const defCount = ((store.schemaCache[local.appid || appid] || {}).defList || []).length;
      const unlocked = local.list.filter(a => a.achieved).length;
      const summary = { unlocked,
        total: defCount > 0 ? Math.max(defCount, unlocked) : null,
        totalKnown: defCount > 0,
        at: new Date().toISOString() };
      if (!defCount && (local.appid || appid)) {
        ensureAchievementSchema(String(local.appid || appid));
      }
      const prev = store.localAch[g.id];
      if (!prev || prev.unlocked !== summary.unlocked || prev.total !== summary.total) {
        store.localAch[g.id] = summary;
        changed = true;
      }
    }
  }
  if (changed) saveStore();
  return changed;
}
async function scanGames() { await scanLocal(); return rebuildGames(); }

// Arte/appid pela busca da loja Steam, com cache local. Com artOnly
// (jogo Steam que já tem appid), busca pelo nome só pela arte com hash
// e NÃO sobrescreve appid/id/launchUri do jogo.
// Arte multi-fonte (v0.4.6): Steam oficial -> catálogo Epic -> GOG ->
// busca de imagens na web, com validação de proporção e cache v3.
// Trocar capa manual continua vencendo (publicState põe a manual na
// frente). Com artOnly (jogo Steam que já tem appid), a busca pelo nome
// é só pela arte e NÃO sobrescreve appid/id/launchUri do jogo.
async function findSteamArt(game, opts = {}) {
  const key = artKeyFor(game.name);
  const cached = getArtCache(game.name);
  const applyArt = fields => {
    if (!fields) return false;
    Art.applyArtToGame(game, fields, { artOnly: opts.artOnly });
    return true;
  };
  // Acerto completo vale; falha/incompleto retenta (teto por sessão).
  if (!artCacheState(cached).shouldRetry) return applyArt(Art.artFromCacheEntry(cached));
  if (!artTracker.shouldAttempt(key)) {
    return cached ? applyArt(Art.artFromCacheEntry(cached)) : false;
  }
  artTracker.recordAttempt(key);
  try {
    const result = await Art.findGameArt(game.name, {
      fetchJson, appid: game.appid || '',
      knownArt: cached ? { tinyImage: cached.tinyImage, headerImage: cached.headerImage,
        capsuleImage: cached.capsuleImage, capsuleImageV5: cached.capsuleImageV5,
        iconUrl: cached.iconUrl } : {},
    });
    const entry = Art.artCacheEntryV3(result);
    if (entry) {
      setArtCache(game.name, mergeArtCacheEntry(cached, entry));
      const details = result.steamDetails;
      if (details && details.type) {
        game.type = details.type; game.isDlc = Boolean(details.isDlc);
        game.parentAppid = details.parentAppid || '';
      }
      saveStore();
      return applyArt({ appid: result.appid, ...result.fields });
    }
    // Nada em nenhuma fonte: falha com expiração curta (6h), sem apagar
    // um acerto antigo que ainda serve de reserva.
    if (!cached || !Art.artFromCacheEntry(cached)) {
      setArtCache(game.name, Art.artMissEntry());
      saveStore();
    }
  } catch (e) { console.log('[arte] busca falhou:', e.message); }
  return cached ? applyArt(Art.artFromCacheEntry(cached)) : false;
}
// Varredura fora das lojas (v0.4.4): SÓ pastas de jogos conhecidas
// (C:–F: \Games \Jogos \Game, %USERPROFILE%\Games/Jogos). Registro de
// desinstalação, Program Files, Desktop e Downloads NÃO são mais fonte —
// eram eles que enchiam a Biblioteca de "jogos aleatórios". Subpasta com
// exe válido entra; rescan substitui os resultados (aleatório antigo
// some), respeitando a remoção lembrada. Prefere faltar a poluir: jogo
// fora dessas pastas entra pela adição manual.
async function scanInstalled() {
  if (!isWin) return;
  // Qualquer pasta de 1º nível dos discos (exceto sistema), descendo
  // 2-3 níveis com sinais fortes de jogo: acha a pasta do Hydra no C:
  // sem voltar a poluir com utilitários. Registro continua fora.
  let lastProgressAt = 0;
  const found = S.scanDriveRoots({ env: process.env,
    drives: ['C', 'D', 'E', 'F', 'G'], removed: store.removedGames,
    // Pasta escolhida pelo usuário (ex.: onde os jogos do Hydra estão):
    // varrida sempre, saída garantida se a detecção automática falhar.
    // v0.4.8: árvore inteira (até 8 níveis), vários jogos por pasta-mãe.
    extraFolders: store.gameFolders || [],
    knownPaths: localGames.map(g => g.installLocation).filter(Boolean),
    onProgress: () => {
      if (Date.now() - lastProgressAt > 800) { lastProgressAt = Date.now(); notify(); }
    } });
  const scanStats = found.stats || null;
  let resolved = [...found].slice(0, 400);
  if (scanStats && scanStats.truncated) {
    // Varredura cortada pelo teto não apaga jogo que ela não alcançou:
    // mantém os anteriores junto dos achados e avisa no estado.
    console.log('[scan] varredura truncada:', scanStats.truncateReason || '');
    const seen = new Set(resolved.map(g => (g.executable || g.id || '').toLowerCase()));
    for (const prev of store.scanGames || []) {
      const key = (prev.executable || prev.id || '').toLowerCase();
      if (key && !seen.has(key)) resolved.push(prev);
    }
  }
  for (const g of resolved) {
    if (!/^\d+$/.test(g.appid || '')) {
      const detected = H.detectAppIdInInstallDir(g.installLocation);
      if (detected) g.appid = String(detected);
    }
  }
  // Arte/appid pelo nome (alimenta capa, ícone e conquistas locais),
  // com teto por rescan; cache completo não consome teto.
  let searchBudget = 80;
  const searchArt = async game => {
    if (artCacheState(getArtCache(game.name)).shouldRetry) {
      if (searchBudget <= 0) return false;
      searchBudget -= 1;
    }
    return findSteamArt(game);
  };
  const searchBatch = async list => {
    for (let i = 0; i < list.length; i += 6) {
      await Promise.allSettled(list.slice(i, i + 6).map(searchArt));
    }
  };
  await searchBatch(store.manualGames);
  await searchBatch(resolved);
  store.scanGames = S.replaceScanGames(store.scanGames, resolved,
    { removed: store.removedGames, roots: S.knownGameFolderRoots(process.env),
      env: process.env });
  saveStore();
}
let rescanning = null;
function libraryRescan(withAccounts = true) {
  if (rescanning) return rescanning;
  rescanning = (async () => {
    // Arte que falhou (ou sem URL com hash) é retentada nesta
    // atualização de biblioteca, com teto por sessão do app.
    try {
      const inv = invalidateFailedArtCache(store.artCache);
      if (inv && inv.cache) store.artCache = inv.cache;
    } catch { /* cache segue como está */ }
    await scanGames(); notify();
    await new Promise(r => setImmediate(r));
    try { await scanInstalled(); } catch (e) { console.log('[scan] falhou:', e.message); }
    await new Promise(r => setImmediate(r));
    refreshLocalAchievements(true);
    rebuildGames(); notify();
    if (withAccounts) await syncAccounts().catch(e => { console.log('[contas] sync falhou:', e.message); });
    commit();
    return publicState();
  })().finally(() => { rescanning = null; });
  return rescanning;
}
function accountsState() {
  const st = store.accounts.steam, ep = store.accounts.epic;
  return {
    steam: { connected: Boolean(st.connected), steamId: st.steamId || '',
      personaName: st.personaName || '',
      syncing: accountSyncing.steam, gameCount: store.accountGames.steam.length,
      lastSync: st.lastSync || null, error: st.error || '' },
    epic: { connected: Boolean(ep.connected), displayName: ep.displayName || '',
      syncing: accountSyncing.epic, gameCount: store.accountGames.epic.length,
      lastSync: ep.lastSync || null, error: ep.error || '' },
  };
}
// Contrato do resumo da última sessão p/ a interface (v0.4.8), com os
// campos legados mantidos. Só existe se já jogou pelo launcher.
function publicLastSession(rec) {
  if (!rec) return null;
  const f = rec.fps || null;
  return { ...rec,
    durationSec: rec.durationSeconds ?? null,
    fps: f ? { ...f, avg: f.avgFps ?? null, low1: f.onePercentLowFps ?? null,
      frameMs: f.avgFrameMs ?? null, samples: f.frameCount ?? null } : null,
    fpsUnavailableReason: f ? '' : (rec.fpsError || ''),
    achievementsUnlocked: Array.isArray(rec.achievementsUnlocked)
      ? rec.achievementsUnlocked : [] };
}
function publicState() {
  if (refreshLocalAchievements(false)) rebuildGames();
  const playtime = {}, lastSessionByGame = {};
  for (const s of store.sessions) {
    if (s.durationSeconds) playtime[s.gameId] = (playtime[s.gameId] || 0) + s.durationSeconds;
    lastSessionByGame[s.gameId] = s; // sessões em ordem: a última vence
  }
  return {
    games: games.map(g => {
      const ach = store.achievements[g.id] || store.localAch[g.id] || null;
      const custom = store.customCovers[g.id];
      // Trava final de nome: número cru/appid/provisório legado nunca
      // chega à tela, venha de onde vier (disco antigo incluso).
      const namePending = Boolean(g.namePending || g.needsName)
        || isUselessSteamName(g.name, g.appid);
      return {
        ...g,
        name: namePending && isUselessSteamName(g.name, g.appid)
          ? 'Buscando nome…' : g.name,
        namePending,
        installed: Boolean(g.installed),
        accountPlaytimeMinutes: g.accountPlaytimeMinutes ?? null,
        achievementsSummary: ach && (ach.total || ach.unlocked)
          ? { unlocked: ach.unlocked || 0, total: ach.total || null } : null,
        achievementsError: (store.achievements[g.id] || {}).error || '',
        icon: g.icon || null, iconCandidates: g.iconCandidates || [],
        cover: custom ? pathToFileURL(custom).href : (g.cover || null),
        hero: g.hero || null, logo: g.logo || null, header: g.header || null,
        favorite: store.favorites.includes(g.id),
        playtimeSeconds: playtime[g.id] || 0,
        lastSession: publicLastSession(lastSessionByGame[g.id] || null),
        description: g.description || (store.steamMeta[g.appid] || {}).description || '',
        achievements: store.achievements[g.id] || null,
      };
    }),
    accounts: accountsState(),
    gameFolders: [...(store.gameFolders || [])],
    settings: getSettings(),
    // Último jogo jogado pelo launcher (card largo da home); deriva das
    // sessões p/ quem já jogava antes deste campo existir.
    lastPlayedId: store.lastPlayedId
      || (store.sessions.length ? store.sessions[store.sessions.length - 1].gameId : null),
    fpsPermission: { needed: Boolean(store.fpsPermission && store.fpsPermission.needed),
      message: (store.fpsPermission && store.fpsPermission.message) || '' },
    activeGameId: activeSession ? activeSession.gameId : null,
  };
}

// ---------- Sessão / processos / PresentMon ----------
function execText(cmd, args, timeout = 10000) {
  return new Promise(resolve => {
    trackChild(execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => resolve(err ? '' : String(stdout || ''))));
  });
}
// Lista detalhada: um PowerShell devolve processos (caminho, pai, data
// de criação) E o PID da janela em primeiro plano — sinais combinados
// p/ achar o jogo mesmo com launcher/anticheat (ZZZ). Reserva: tasklist
// sem caminho/foco. known=false = não sabemos; sessão nunca morre por
// listagem falha/vazia.
async function listProcessesDetailed(timeoutMs = 9000) {
  if (!isWin) return { processes: [], foregroundPid: null, known: false };
  const { file, args } = buildProcessListCommand();
  const out = await execText(file, args, timeoutMs);
  if (out) {
    const parsed = parseProcessListOutput(out);
    if (parsed.known && parsed.processes.length) return parsed;
  }
  const tasklist = parseTasklistCsv(await execText('tasklist', ['/fo', 'csv', '/nh'], 6000));
  return { processes: tasklist, foregroundPid: null, known: tasklist.length > 0 };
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
  overlayHotkey.visible = overlayData.visible;
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('overlay:data', overlayData);
}
function killPresentMon(session) {
  if (session.pmRestartTimer) { clearTimeout(session.pmRestartTimer); session.pmRestartTimer = null; }
  if (session.presentmon) {
    const pm = session.presentmon; session.presentmon = null;
    killChildTree(pm);
  }
}
function setFpsPermission(needed, message) {
  store.fpsPermission = { needed: Boolean(needed), message: message || '' };
  overlayData.fpsPermission = { ...store.fpsPermission };
  saveStore(); notify();
}
function startPresentMon(session) {
  if (session.finishing || !session.pid) return;
  const exe = presentMonPath();
  if (!exe) {
    const classified = classifyPresentMonError({ presentMonFound: false });
    session.fpsError = classified.reason;
    overlayData.status = classified.reason;
    overlayData.fpsError = classified.reason;
    overlayData.state = 'unavailable';
    sendOverlay(); return;
  }
  const { file, args } = buildPresentMonCommand({ exe, pid: session.pid });
  let child;
  try { child = spawn(file, args, { windowsHide: true }); }
  catch (e) {
    const d = session.fpsCtl.noteExit({ spawnError: e,
      processAlive: session.alive, sessionActive: activeSession === session });
    session.fpsError = d.error ? d.error.reason : `Não foi possível iniciar o PresentMon: ${e.message}`;
    overlayData.status = session.fpsError; overlayData.fpsError = session.fpsError;
    overlayData.state = 'unavailable'; sendOverlay(); return;
  }
  session.presentmon = trackChild(child);
  let buffer = '', header = null, handled = false; // novos a cada (re)início
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/); buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      if (!header && !/^\d/.test(line)) { header = line; continue; }
      const text = header ? `${header}\n${line}` : line;
      const { frames } = parsePresentMonCsv(text, { processId: session.pid });
      if (frames.length) session.fpsCtl.addFrames(frames);
    }
    session.frames = session.fpsCtl.frames;
    const st = session.fpsCtl.status();
    if (st.fps) {
      if (store.fpsPermission.needed) setFpsPermission(false, '');
      overlayData.fps = st.fps; overlayData.frameMs = st.frameMs;
      overlayData.status = st.reason; overlayData.fpsError = '';
      overlayData.state = 'measuring';
    }
    sendOverlay();
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
  const onExit = (code, signal, spawnError) => {
    if (handled) return; handled = true;
    if (session.presentmon !== child) return; // substituído (troca de pid/fim)
    session.presentmon = null;
    const d = session.fpsCtl.noteExit({ code, signal, stderr, spawnError,
      processAlive: session.alive,
      sessionActive: activeSession === session && !session.finishing });
    if (d.action === 'restart') {
      overlayData.status = `PresentMon encerrou (${d.error.reason}); reiniciando a medição (${d.attempt}/${d.maxRestarts})…`;
      overlayData.state = 'waiting'; sendOverlay();
      session.pmRestartTimer = setTimeout(() => {
        if (activeSession === session && !session.finishing && session.pid) {
          session.fpsCtl.noteProcess(session.pid);
          startPresentMon(session);
        }
      }, d.delayMs);
      return;
    }
    if (d.action === 'give-up' && d.error) {
      if (d.error.needsElevation) setFpsPermission(true, d.error.reason);
      session.fpsError = d.error.reason;
      overlayData.status = d.error.hint ? `${d.error.reason} ${d.error.hint}` : d.error.reason;
      overlayData.fpsError = d.error.reason;
      overlayData.state = 'unavailable';
      overlayData.fps = null; overlayData.frameMs = null; sendOverlay();
    }
  };
  child.on('error', e => onExit(null, null, e));
  child.on('close', code => onExit(code, null, null));
}
function sessionRecord(session, endedAt, result) {
  const r = result || session.lastResult
    || (session.controller ? session.controller.snapshot() : null);
  const summary = session.fpsCtl ? session.fpsCtl.summary()
    : summarizeFrames(session.frames);
  const fpsError = summary ? null
    : (session.fpsError || (session.fpsCtl ? session.fpsCtl.finalError() : null)
      || 'Medição indisponível nesta sessão.');
  return {
    gameId: session.gameId, startedAt: new Date(session.startedAt).toISOString(),
    endedAt: endedAt ? new Date(endedAt).toISOString() : null,
    // Horas desde o clique, assim que qualquer sinal forte confirma;
    // sem confirmação, null — nunca inventa duração.
    durationSeconds: r ? r.durationSeconds : null,
    monitored: Boolean(r && r.confirmed),
    fps: summary, fpsError,
    achievementsUnlocked: session.achUnlockedSession || [],
    tips: performanceTips(summary, fpsError),
  };
}
function saveSessionProgress(session) {
  if (!session.record) return;
  Object.assign(session.record, sessionRecord(session, null));
  session.lastSaveAt = Date.now();
  saveStore();
}
// Vigia arquivos de conquista do emulador durante a sessão (mtime).
// Throttle de 6s: são centenas de caminhos candidatos p/ conferir.
function checkAchievementFiles(session) {
  if (!session.achCandidates.length) return;
  const now = Date.now();
  if (session.achCheckedAt && now - session.achCheckedAt < 6000) return;
  session.achCheckedAt = now;
  let changed = false;
  for (const file of session.achCandidates) {
    let mtime = 0;
    try { mtime = fs.statSync(file).mtimeMs; } catch {}
    if (mtime && session.achMtimes[file] !== mtime) { session.achMtimes[file] = mtime; changed = true; }
  }
  if (!changed) return;
  const { list } = H.readLocalAchievements(process.env, session.appid, session.installLocation);
  const fresh = H.diffUnlocked(session.achSnapshot, list);
  session.achSnapshot = list;
  if (list.length) {
    // Arquivo local só lista desbloqueadas: total real vem do schema
    // (refreshLocalAchievements); aqui preserva o total conhecido.
    const prevAch = store.localAch[session.gameId] || {};
    store.localAch[session.gameId] = { unlocked: list.filter(a => a.achieved).length,
      total: prevAch.total ?? null, totalKnown: Boolean(prevAch.totalKnown),
      at: new Date().toISOString() };
    saveStore(); notify();
  }
  for (const a of fresh) {
    const def = findAchievementDef(session.appid, a.apiName);
    session.achUnlockedSession.push({
      name: (def && def.displayName) || a.name || a.apiName.replace(/_/g, ' '),
      icon: (def && def.icon) || a.icon || '',
      unlockedAt: new Date().toISOString() });
    emitAchievementUnlocked(session.game, a.apiName);
  }
}
function emitAchievementUnlocked(game, apiName) {
  const send = d => {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('achievement:unlocked',
      { gameName: game.name, achievementName: (d && d.displayName) || apiName.replace(/_/g, ' '),
        icon: (d && d.icon) || '' });
  };
  const def = findAchievementDef(game.appid, apiName);
  if (!def && /^\d+$/.test(game.appid || '')) {
    fetchSteamAchievementDefs(game.appid)
      .then(() => send(findAchievementDef(game.appid, apiName)))
      .catch(() => send(null));
  } else send(def);
}
function sendOverlayPeriodic(session) {
  const ach = store.achievements[session.gameId] || store.localAch[session.gameId] || null;
  overlayData.achievements = ach && (ach.total || ach.unlocked)
    ? { unlocked: ach.unlocked || 0, total: ach.total || null } : null;
  overlayData.sessionAchievements = session.achUnlockedSession || [];
  overlayData.fpsPermission = { needed: Boolean(store.fpsPermission.needed),
    message: store.fpsPermission.message || '' };
  const r = session.lastResult;
  const base = (r && r.countingSince) || session.startedAt;
  overlayData.startedAt = base;
  overlayData.elapsedSeconds = Math.max(0, Math.floor((Date.now() - base) / 1000));
  if (session.fpsCtl && session.pid) {
    const st = session.fpsCtl.status();
    if (st.fps) {
      overlayData.fps = st.fps; overlayData.frameMs = st.frameMs;
      overlayData.status = st.reason; overlayData.fpsError = '';
      overlayData.state = 'measuring';
    } else if (st.code !== 'starting' && st.reason) {
      overlayData.status = st.hint ? `${st.reason} ${st.hint}` : st.reason;
      overlayData.fpsError = st.reason;
      overlayData.state = st.code === 'waiting-process' ? 'waiting' : 'unavailable';
    }
  }
  sendOverlay();
}
async function pollSession() {
  const session = activeSession;
  if (!session || session.polling) return;
  session.polling = true;
  try {
    const { processes, foregroundPid, known } = await listProcessesDetailed();
    if (activeSession !== session) return;
    const r = session.controller.update(
      { now: Date.now(), processes, known, foregroundPid });
    session.lastResult = r;
    session.state = r.state;
    session.pid = r.pid; session.processName = r.processName;
    session.alive = r.alive; session.lastSeenAt = r.lastSeenAt;
    // Silêncio do observador de F9 vira diagnóstico, não mistério.
    const sil = f9Supervisor.checkSilence();
    if (sil.silent) overlayHotkey.watcherError = sil.watcherError;
    if (shouldAutoShowOverlay(session, r.confirmed)) {
      session.overlayShownOnce = true;
      showOverlay();
    }
    if (r.justConfirmed && !session.record) {
      session.record = sessionRecord(session, null, r);
      store.sessions.push(session.record);
      if (store.sessions.length > 500) store.sessions = store.sessions.slice(-500);
      saveStore(); notify();
    }
    if (r.recaptureFps && r.pid) {
      // Troca launcher -> jogo (ou principal voltou): recaptura no PID novo.
      killPresentMon(session);
      session.fpsCtl.noteProcess(r.pid);
      session.fpsError = null;
      startPresentMon(session);
    } else if (r.pid && !session.presentmon && !session.pmRestartTimer
        && session.fpsCtl.capturingPid !== r.pid) {
      session.fpsCtl.noteProcess(r.pid);
      startPresentMon(session);
    }
    if (r.mainMissing && r.detection && !r.detection.current) {
      session.fpsCtl.noteProcessGone();
      killPresentMon(session);
    }
    if (!r.pid) {
      overlayData.status = describeSessionState(r);
      overlayData.state = 'waiting';
      overlayData.fpsError = '';
    }
    if (r.shouldSave && session.record) saveSessionProgress(session);
    checkAchievementFiles(session);
    sendOverlayPeriodic(session);
    if (r.state === 'ended' || r.state === 'notfound') finishSession(r.state);
  } finally { session.polling = false; }
}
function finishSession(reason = 'ended') {
  const session = activeSession;
  if (!session) return;
  activeSession = null;
  session.finishing = true;
  // Fim da sessão = fim do overlay e do observador de F9, sempre.
  stopF9Watcher();
  f9Supervisor.reset();
  hideOverlay();
  f9Gate.reset();
  if (session.pollTimer) clearInterval(session.pollTimer);
  killPresentMon(session);
  const r = session.controller
    ? session.controller.finish(Date.now(), reason) : session.lastResult;
  session.lastResult = r;
  session.state = r ? r.state : reason;
  const endedAt = r && r.endedAt ? r.endedAt : Date.now();
  const record = sessionRecord(session, endedAt, r);
  if (session.record) Object.assign(session.record, record);
  else store.sessions.push(record);
  if (store.sessions.length > 500) store.sessions = store.sessions.slice(-500);
  saveStore();
  // Conquistas Steam desbloqueadas durante a sessão entram no resumo:
  // relê a lista e filtra pelo horário de desbloqueio na janela.
  if (session.game && session.game.source === 'steam') {
    const recRef = session.record || record;
    const startedMs = session.startedAt;
    fetchAchievements(session.game).then(res => {
      if (!res || !Array.isArray(res.list)) return;
      const inWindow = res.list.filter(a => a.achieved && a.unlockTime
        && Number(a.unlockTime) * (Number(a.unlockTime) < 1e12 ? 1000 : 1) >= startedMs - 60000)
        .map(a => ({ name: a.name, icon: a.icon || '',
          unlockedAt: new Date(Number(a.unlockTime) * (Number(a.unlockTime) < 1e12 ? 1000 : 1)).toISOString() }));
      if (inWindow.length) {
        recRef.achievementsUnlocked = inWindow;
        saveStore(); notify();
      }
    }).catch(() => {});
  }
  overlayData = { visible: false, gameName: '', fps: null, frameMs: null, startedAt: null,
    state: 'idle', fpsError: '',
    status: record.fps ? `Última sessão: média ${record.fps.avgFps} FPS · 1% low ${record.fps.onePercentLowFps} FPS.`
      : `Sessão encerrada sem medição de FPS. ${record.fpsError || ''}`.trim() };
  sendOverlay(); notify();
}
function beginSession(game, knownPid, baseline) {
  if (activeSession) finishSession('replaced');
  const startedAt = Date.now();
  const appid = /^\d+$/.test(game.appid || '') ? game.appid : '';
  const session = { gameId: game.id, game, appid, installLocation: game.installLocation || '',
    executable: game.executable || '', processName: '', startedAt,
    controller: createSessionController({ startedAt, gameName: game.name,
      executable: game.executable || '', installLocation: game.installLocation || '',
      baseline: baseline || null, knownPid: knownPid || null }),
    fpsCtl: createFpsCaptureController(),
    state: knownPid ? 'running' : 'waiting',
    pid: knownPid || null, lastSeenAt: knownPid ? startedAt : null,
    frames: [], presentmon: null, pmRestartTimer: null,
    finishing: false, alive: Boolean(knownPid), lastResult: null, overlayShownOnce: false,
    fpsError: null, pollTimer: null, record: null,
    lastSaveAt: startedAt, polling: false, achCandidates: [], achMtimes: {}, achSnapshot: [], achUnlockedSession: [] };
  if (isWin && (appid || session.installLocation)) {
    session.achCandidates = H.candidateFiles(process.env, appid, session.installLocation);
    for (const f of session.achCandidates) {
      try { session.achMtimes[f] = fs.statSync(f).mtimeMs; } catch {}
    }
    session.achSnapshot = H.readLocalAchievements(process.env, appid, session.installLocation).list;
  }
  activeSession = session;
  store.lastPlayedId = game.id; saveStore();
  // Sessão nova começa com overlay fechado, gate limpo, janela do
  // overlay pré-criada (1º F9 não espera criar janela) e observador de
  // F9 de pé — inclusive "aguardando processo", que já conta como
  // sessão ativa para o F9. Nada disso pode derrubar a sessão.
  f9Gate.reset();
  f9Supervisor.reset();
  hideOverlay();
  ensureOverlayWindow();
  startF9Watcher(session);
  overlayData = { visible: false, gameName: game.name, fps: null, frameMs: null,
    startedAt, state: knownPid ? 'waiting' : 'waiting', fpsError: '',
    status: knownPid ? 'Iniciando medição de FPS…' : 'Aguardando o processo do jogo aparecer…' };
  sendOverlay(); notify();
  if (knownPid) {
    session.lastResult = session.controller.snapshot();
    session.record = sessionRecord(session, null, session.lastResult);
    store.sessions.push(session.record); saveStore();
    session.fpsCtl.noteProcess(knownPid);
    startPresentMon(session);
  }
  session.pollTimer = setInterval(pollSession, 2000);
  setTimeout(pollSession, 1200);
}

// ---------- Janelas ----------
function createMainWindow() {
  mainWin = new BrowserWindow({ width: 1280, height: 800, minWidth: 760, minHeight: 520, backgroundColor: '#070812',
    title: 'Lume Launcher', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWin.on('close', e => {
    // Fechar p/ tray só esconde; qualquer outro fechamento é saída de
    // verdade (shutdownApp no before-quit mata ajudantes/tray).
    if (!quitting && getSettings().closeToTray) {
      e.preventDefault();
      mainWin.hide();
    }
  });
  mainWin.on('closed', () => {
    mainWin = null;
    // Sem isto, a janela do overlay (pré-criada e escondida) segurava o
    // app vivo e invisível: window-all-closed nunca disparava, a trava
    // de instância única ficava presa e reabrir não mostrava nada
    // (bug "depois de fechado o app não abre mais").
    if (!quitting && !getSettings().closeToTray) app.quit();
  });
}
function showMainWindow() {
  if (!mainWin || mainWin.isDestroyed()) createMainWindow();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
}
// Tray só existe com closeToTray ligado. Sair da tray é saída de
// verdade: app.quit() -> before-quit -> shutdownApp (destrói a tray,
// mata ajudantes, libera a trava). A tray nunca recria o bug 1.
async function ensureTray() {
  if (tray || !isWin) return tray;
  let icon = nativeImage.createEmpty();
  try { icon = await app.getFileIcon(process.execPath, { size: 'small' }); } catch {}
  if (tray) return tray; // corrida: outra chamada criou enquanto esperava
  tray = new Tray(icon);
  tray.setToolTip('Lume Launcher');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir', click: () => showMainWindow() },
    { type: 'separator' },
    { label: 'Sair', click: () => app.quit() },
  ]));
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  return tray;
}
function destroyTray() {
  if (tray) { try { tray.destroy(); } catch {} tray = null; }
}
// Aplica settings persistidas ao SO/janela. openAtLogin só no app
// empacotado (em dev registraria o electron.exe cru).
function applySettings() {
  const s = getSettings();
  if (s.closeToTray) ensureTray().catch(() => {});
  else destroyTray();
  if (isWin && app.isPackaged) {
    try {
      app.setLoginItemSettings({ openAtLogin: s.openAtLogin, path: process.execPath });
    } catch {}
  }
}
function createOverlayWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({ width: 340, height: 150, x: workArea.x + 18, y: workArea.y + 18,
    frame: false, transparent: true, resizable: false, movable: false, focusable: false,
    alwaysOnTop: true, skipTaskbar: true, show: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  overlayWin = win;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  win.webContents.on('did-finish-load', sendOverlay);
  win.on('closed', () => {
    if (overlayWin === win) overlayWin = null; // recria no próximo uso
    overlayHotkey.visible = false;
    overlayData.visible = false;
  });
}
// Janela pré-criada e escondida; recria se foi destruída. Falha aqui
// nunca derruba sessão/FPS — só o overlay fica indisponível.
function ensureOverlayWindow() {
  if (overlayWin && !overlayWin.isDestroyed()) return overlayWin;
  try { createOverlayWindow(); } catch (e) {
    console.log('[overlay] não foi possível criar a janela:', e.message);
    overlayWin = null;
  }
  return overlayWin;
}
function hideOverlay() {
  if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) overlayWin.hide();
  overlayHotkey.visible = false;
  overlayData.visible = false;
  sendOverlay();
}
// Mostrar/esconder derivado da janela real (nada de flag dessincronizada).
// A cada exibição: sempre no topo (screen-saver), sem roubar foco do jogo
// (showInactive + focusable false), clique atravessa (forward). Overlay
// SÓ abre com sessão de jogo ativa — sem sessão, qualquer fonte (F9 pelo
// atalho global, observador ou IPC) só garante que ele está fechado.
// Abrir/fechar o overlay nunca toca na sessão/horas/FPS.
function showOverlay() {
  if (!canOpenOverlay(activeSession)) { hideOverlay(); return false; }
  const win = ensureOverlayWindow();
  if (!win) return false;
  if (!win.isVisible()) {
    // Canto superior esquerdo do monitor onde o cursor está (em geral o
    // do jogo, em setup com mais de um monitor).
    try {
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      win.setBounds({ x: display.workArea.x + 18, y: display.workArea.y + 18, width: 340, height: 150 });
    } catch {}
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true, { forward: true });
    try { win.setFocusable(false); } catch {}
    win.showInactive();
    win.moveTop();
  }
  overlayHotkey.visible = win.isVisible();
  overlayData.visible = overlayHotkey.visible;
  sendOverlay();
  return overlayHotkey.visible;
}
function toggleOverlay(source = 'button') {
  if (!canOpenOverlay(activeSession)) {
    hideOverlay();
    notify();
    return false;
  }
  const win = ensureOverlayWindow();
  if (!win) return false;
  overlayHotkey.lastToggleAt = Date.now();
  if (win.isVisible()) hideOverlay();
  else showOverlay();
  notify(); // diagnóstico do F9 ao vivo no estado
  return overlayHotkey.visible;
}
// Um aperto físico de F9, venha do globalShortcut ou do observador:
// trava de sessão primeiro (sem jogo, não faz nada e nem consome o
// gate), dedupe entre as fontes depois. Ver lib/f9watcher.
function handleF9Press(source) {
  const now = Date.now();
  overlayHotkey.lastF9At = now;
  overlayHotkey.lastF9Source = source;
  const decision = decideF9Toggle({ session: activeSession, source, now, gate: f9Gate });
  if (!decision.toggle) {
    // Sem notify: F9 segurado/repetido não pode virar enxurrada de
    // re-render; o diagnóstico fica nos campos de overlayHotkey.
    console.log(`[overlay] F9 (${source}) ignorado: ${decision.reason}`);
    return false;
  }
  return toggleOverlay(source);
}
// Observador de F9 da sessão: PowerShell leve lendo o estado físico da
// tecla (GetAsyncKeyState, sem hook e sem injeção) e imprimindo
// LUME_F9_DOWN a cada aperto. Nasce com a sessão, morre com ela (e no
// fechamento do app; se o launcher cair, o próprio script percebe o pai
// sumido e sai). Se o PowerShell falhar/for barrado, loga, marca no
// diagnóstico e segue só com o globalShortcut — sem loop de reinício.
function startF9Watcher(session) {
  if (!isWin || !session) return;
  if (f9Watcher && f9Watcher.session === session && !f9Watcher.child.killed) return;
  stopF9Watcher();
  const { file, args } = buildF9WatcherCommand({ parentPid: process.pid });
  let child;
  try {
    child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    overlayHotkey.watcherRunning = false;
    overlayHotkey.watcherReady = false;
    overlayHotkey.watcherError = `Observador F9 não iniciou: ${e.message}`;
    console.log('[overlay]', overlayHotkey.watcherError);
    notify();
    return;
  }
  const watcher = { child: trackChild(child), session, stopping: false };
  f9Watcher = watcher;
  f9Supervisor.noteStart();
  overlayHotkey.watcherRunning = true;
  overlayHotkey.watcherReady = false;
  overlayHotkey.watcherError = '';
  const parser = createF9LineBuffer();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    for (const ev of parser.push(chunk)) {
      const sup = f9Supervisor.noteEvent(ev);
      overlayHotkey.watcherError = sup.watcherError || '';
      overlayHotkey.watcherReady = Boolean(sup.ready);
      if (ev.type === 'ready' || ev.type === 'alive' || ev.type === 'down') {
        overlayHotkey.lastWatcherAt = Date.now();
      }
      if (ev.type === 'ready') {
        console.log('[overlay] observador F9 pronto (GetAsyncKeyState)');
        notify();
      } else if (ev.type === 'down') {
        // Linha atrasada de sessão já encerrada/trocada não alterna nada.
        if (activeSession === session) handleF9Press('watcher');
      } else if (ev.type === 'up') {
        // Soltar a tecla libera o gate p/ abrir/fechar rápido funcionar,
        // sem alternar nada.
        decideF9Toggle({ session: activeSession, source: 'watcher',
          now: Date.now(), gate: f9Gate, eventType: 'up' });
      } else if (ev.type === 'error') {
        console.log('[overlay]', overlayHotkey.watcherError);
        notify();
      }
    }
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-500); });
  let exitHandled = false;
  const onExit = (code, signal, spawnError) => {
    if (exitHandled || watcher.stopping || f9Watcher !== watcher) return;
    exitHandled = true;
    f9Watcher = null;
    overlayHotkey.watcherRunning = false;
    overlayHotkey.watcherReady = false;
    const d = f9Supervisor.noteExit({ code, signal, stderr, spawnError,
      sessionActive: activeSession === session && shouldRunF9Watcher(session) });
    overlayHotkey.watcherError = d.watcherError || '';
    console.log('[overlay]', overlayHotkey.watcherError,
      stderr.trim() ? `(${stderr.trim().slice(0, 300)})` : '');
    notify();
    if (d.shouldRestart) {
      setTimeout(() => {
        if (activeSession === session && shouldRunF9Watcher(session)) {
          startF9Watcher(session);
        }
      }, d.delayMs || 3000);
    }
  };
  child.on('error', e => onExit(null, null, e));
  child.on('close', code => onExit(code, null, null));
  notify();
}
function stopF9Watcher() {
  const watcher = f9Watcher;
  f9Watcher = null;
  overlayHotkey.watcherRunning = false;
  overlayHotkey.watcherReady = false;
  if (!watcher) return;
  watcher.stopping = true;
  killChildTree(watcher.child);
}
// F9 global (reserva do observador): se já está registrado por nós, não
// desregistra à toa; senão tenta e retenta algumas vezes (outro app pode
// soltar o atalho). Registrado ou não, sem sessão ativa ele não abre o
// overlay — handleF9Press trava.
function registerOverlayHotkey(attempt = 0) {
  if (globalShortcut.isRegistered('F9')) {
    overlayHotkey = { ...overlayHotkey, registered: true, error: '',
      visible: Boolean(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) };
    notify();
    return true;
  }
  let ok = false;
  try {
    ok = globalShortcut.register('F9', () => handleF9Press('globalShortcut'))
      && globalShortcut.isRegistered('F9');
  } catch (e) { console.log('[overlay] registro F9 falhou:', e.message); }
  overlayHotkey = { ...overlayHotkey, registered: Boolean(ok),
    error: ok ? '' : 'F9 não registrou no atalho global (outro programa pode estar usando a tecla). '
      + 'Durante a sessão, o observador de tecla tenta o caminho alternativo. '
      + 'Em tela cheia exclusiva o overlay pode não aparecer por cima do jogo; prefira janela sem bordas.' };
  console.log(`[overlay] F9 registrado: ${ok}`);
  notify();
  if (!ok && attempt < 3) setTimeout(() => registerOverlayHotkey(attempt + 1), 5000 * (attempt + 1));
  return ok;
}
// ---------- Contas ----------
// Steam SEM chave de API: o Erik só clica em "Conectar Steam" e entra na
// página oficial de login da loja, numa partição persistente do Electron
// (persist:lume-steam). A senha nunca passa pelo app; guardamos só a
// sessão (cookies) nessa partição, neste PC. O sync usa a MESMA partição:
// dynamicstore/userdata (appids possuídos) + steamcommunity/my/games
// (nomes, horas, resumo de conquistas). Sem sessão não há biblioteca —
// por isso conectar sempre abre o login oficial (já logado, redireciona
// e fecha rápido).
const STEAM_PARTITION = 'persist:lume-steam';
const STEAM_LOGIN_URL = 'https://store.steampowered.com/login/';
const STEAM_EXPIRED = 'Sessão da Steam expirou — clique em Conectar Steam para entrar de novo.';
function steamSession() {
  try { return session.fromPartition(STEAM_PARTITION); } catch { return null; }
}
// Cookie steamLoginSecure: valor "steamid%7C%7C<token>". Devolve o
// SteamID64 quando dá p/ extrair e se há cookie de login na partição.
async function steamCookie() {
  const ses = steamSession();
  if (!ses) return { steamId: '', hasCookie: false };
  try {
    const cookies = await ses.cookies.get({ name: 'steamLoginSecure' });
    for (const c of cookies) {
      let value = c.value || '';
      try { value = decodeURIComponent(value); } catch { /* valor cru */ }
      const m = value.match(/^(\d{17})/) || value.match(/(\d{17})/);
      if (m) return { steamId: m[1], hasCookie: true };
    }
    return { steamId: '', hasCookie: cookies.length > 0 };
  } catch { return { steamId: '', hasCookie: false }; }
}
async function steamFetchText(url, timeoutMs = 20000) {
  const ses = steamSession();
  if (!ses) throw new Error('sessão Steam indisponível');
  const res = await ses.fetch(url, { signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': `Lume-Launcher/${app.getVersion()}` } });
  return { ok: res.ok, status: res.status, text: await res.text(), url: res.url || url };
}
const isSteamLoginUrl = url => {
  try { return /\/login(\/|$)/.test(new URL(url).pathname); } catch { return false; }
};
// Definições de conquistas sem chave: página pública de conquistas do
// jogo. Ela traz nome/ícone (não o apiName do emulador), então o cache
// guarda a lista de defs e o casamento com o arquivo local é por nome
// normalizado (com variantes sem prefixo ACH_/achievement_).
const schemaFetchInFlight = new Set();
async function fetchSteamAchievementDefs(appid) {
  const cached = store.schemaCache[appid];
  if (cached && cached.defList && cached.defList.length
      && Date.now() - cached.at < 30 * 24 * 3600 * 1000) return cached;
  // Falha recente não martela a Steam: tenta de novo em 6h.
  if (cached && cached.failedAt && Date.now() - cached.failedAt < 6 * 3600 * 1000) {
    return cached.defList && cached.defList.length ? cached : { defs: {}, defList: [] };
  }
  try {
    // Schema completo sem chave (stats/<appid> e app/<appid>, pt + en
    // para casar apiName): é daqui que vem o TOTAL real de conquistas.
    const schema = await H.fetchSteamAchievementSchema(appid,
      url => fetchJson(url, {}, 12000));
    const defList = ((schema && schema.list) || []).filter(a => a && a.name).map(a => ({
      displayName: a.name, englishName: a.englishName || '',
      description: a.description || '',
      icon: a.icon || '', icongray: a.iconGray || a.icongray || '' }));
    if (defList.length) {
      const defs = {};
      for (const d of defList) defs[H.normalizeAchievementName(d.displayName)] = d;
      store.schemaCache[appid] = { defs, defList, at: Date.now() };
      saveStore();
      return store.schemaCache[appid];
    }
  } catch (e) { console.log('[steam] defs de conquistas indisponíveis:', e.message); }
  store.schemaCache[appid] = { ...(cached || {}), failedAt: Date.now() };
  saveStore();
  return cached && cached.defList && cached.defList.length ? cached : { defs: {}, defList: [] };
}
// Busca o schema em background (uma vez por appid) para o total real
// aparecer no painel sem precisar abrir a página do jogo.
function ensureAchievementSchema(appid) {
  if (!appid || schemaFetchInFlight.has(appid)) return;
  const cached = store.schemaCache[appid];
  if (cached && cached.defList && cached.defList.length) return;
  if (cached && cached.failedAt && Date.now() - cached.failedAt < 6 * 3600 * 1000) return;
  schemaFetchInFlight.add(appid);
  fetchSteamAchievementDefs(appid)
    .then(() => { refreshLocalAchievements(true); rebuildGames(); notify(); })
    .catch(() => {})
    .finally(() => schemaFetchInFlight.delete(appid));
}
function findAchievementDef(appid, apiName) {
  const cache = store.schemaCache[appid] || {};
  const defs = cache.defs || {};
  if (defs[apiName]) return defs[apiName]; // cache antigo por apiName
  const target = H.normalizeAchievementName(apiName);
  if (defs[target]) return defs[target];
  return (cache.defList || []).find(d => H.normalizeAchievementName(d.displayName) === target) || null;
}
// Janela de login oficial da Epic. Nunca pede senha no app: quem captura
// é a página oficial; interceptamos só o retorno.
function authWindow(url, title, onNavigate) {
  return new Promise(resolve => {
    const win = new BrowserWindow({ width: 560, height: 760, title, autoHideMenuBar: true,
      parent: mainWin || undefined, webPreferences: { contextIsolation: true, nodeIntegration: false } });
    let done = false;
    const finish = value => { if (!done) { done = true; if (!win.isDestroyed()) win.close(); resolve(value); } };
    const check = async currentUrl => {
      try { const v = await onNavigate(currentUrl, win); if (v) finish(v); } catch {}
    };
    win.webContents.on('will-redirect', (e, u) => { if (u.startsWith(A.STEAM_RETURN)) e.preventDefault(); check(u); });
    win.webContents.on('will-navigate', (_e, u) => check(u));
    win.webContents.on('did-navigate', (_e, u) => check(u));
    win.webContents.on('did-finish-load', () => check(win.webContents.getURL()));
    win.on('closed', () => finish(null));
    win.loadURL(url);
  });
}
let steamSyncPromise = null, steamConnectPromise = null, epicSyncPromise = null;
let steamNameRetryTimer = null;
function scheduleSteamNameRetry(plan) {
  if (steamNameRetryTimer) { clearTimeout(steamNameRetryTimer); steamNameRetryTimer = null; }
  if (!plan || !plan.nextRetryAt) return;
  const delay = Math.min(Math.max(plan.nextRetryAt - Date.now(), 60000), 6 * 3600 * 1000);
  steamNameRetryTimer = setTimeout(() => {
    steamNameRetryTimer = null;
    if (store.accounts.steam.connected) {
      syncSteam().catch(e => { console.log('[steam] retry de nomes falhou:', e.message); });
    }
  }, delay);
  if (steamNameRetryTimer.unref) steamNameRetryTimer.unref();
}
function syncSteam() {
  if (steamSyncPromise) return steamSyncPromise;
  steamSyncPromise = doSyncSteam().finally(() => { steamSyncPromise = null; });
  return steamSyncPromise;
}
async function doSyncSteam() {
  const st = store.accounts.steam;
  if (!st.connected) return;
  accountSyncing.steam = true;
  notify();
  try {
    const cookie = await steamCookie();
    if (cookie.steamId) st.steamId = cookie.steamId;
    if (!cookie.hasCookie) { st.error = STEAM_EXPIRED; return; }
    const userdata = await steamFetchText('https://store.steampowered.com/dynamicstore/userdata/');
    if (isSteamLoginUrl(userdata.url) || userdata.status === 401 || userdata.status === 403) {
      st.error = STEAM_EXPIRED; return; // biblioteca já sincronizada fica
    }
    if (!userdata.ok) throw Object.assign(new Error('userdata'), { status: userdata.status });
    let parsed = null;
    try { parsed = JSON.parse(userdata.text); } catch { /* parser aceita texto */ }
    const rawAppids = A.parseDynamicStoreUserdata(parsed !== null ? parsed : userdata.text);
    const appids = [...new Set((rawAppids || []).map(String).filter(id => /^\d+$/.test(id)))];
    if (!appids.length) { st.error = STEAM_EXPIRED; return; }
    // Página de jogos da conta: nomes, horas e resumo de conquistas.
    // Se ela pedir login (sessão da community separada), seguimos só com
    // userdata + nomes públicos, sem declarar a sessão morta.
    let pageGames = [];
    try {
      const page = await steamFetchText('https://steamcommunity.com/my/games/?tab=all', 25000);
      if (page.ok && !isSteamLoginUrl(page.url)) {
        pageGames = A.parseSteamGamesPage(page.text) || [];
      }
    } catch (e) { console.log('[steam] página de jogos indisponível:', e.message); }
    const metaByAppid = {};
    for (const g of pageGames) {
      if (g && g.appid) metaByAppid[String(g.appid)] = { ...g, appid: String(g.appid) };
    }
    const prevByAppid = new Map(store.accountGames.steam.map(g => [String(g.appid), g]));
    for (const appid of appids) {
      const meta = metaByAppid[appid] || (metaByAppid[appid] = { appid });
      if (!meta.name || isUselessSteamName(meta.name, appid)) {
        meta.name = '';
        const prev = prevByAppid.get(appid);
        const cached = store.steamMeta[appid];
        if (prev && prev.name && !prev.namePending
            && !isUselessSteamName(prev.name, appid)) {
          meta.name = prev.name;
          if (meta.playtimeMinutes == null) meta.playtimeMinutes = prev.accountPlaytimeMinutes;
          if (!meta.lastPlayedUnix) meta.lastPlayedUnix = prev.lastPlayedUnix;
        } else if (cached && cached.name && !isUselessSteamName(cached.name, appid)) meta.name = cached.name;
      }
    }
    // Tipo/DLC/arte já conhecidos do cache entram no meta da conta.
    for (const appid of appids) {
      const cached = store.steamMeta[appid];
      if (!cached) continue;
      const meta = metaByAppid[appid];
      if (!meta.type && cached.type) {
        meta.type = cached.type; meta.isDlc = Boolean(cached.isDlc);
        meta.parentAppid = cached.parentAppid || '';
      }
      if (!meta.headerImage && cached.header) meta.headerImage = cached.header;
      if (!meta.capsuleImage && cached.capsuleImage) meta.capsuleImage = cached.capsuleImage;
      if (!meta.capsuleImageV5 && cached.capsuleImageV5) meta.capsuleImageV5 = cached.capsuleImageV5;
      if (!meta.iconUrl && cached.iconUrl) meta.iconUrl = cached.iconUrl;
      if (!meta.description && cached.description) meta.description = cached.description;
      if (cached.failedAt) meta.failedAt = cached.failedAt;
      if (cached.notFound) meta.notFound = true;
    }
    // Nome/tipo de TODOS os appids, sem teto que exija apertar de novo
    // (v0.4.8): o planejador devolve todos os lotes; busca em background
    // com concorrência limitada até completar.
    // failedAt recente vai p/ deferred e não consome vaga dos demais.
    const plan = A.planSteamMetadata(appids, metaByAppid,
      { batchSize: 25, concurrency: 6 });
    notify();
    for (const batch of plan.batches) {
      await Promise.allSettled(batch.map(async appid => {
        const url = `https://store.steampowered.com/api/appdetails?appids=${appid}&filters=basic&cc=br&l=portuguese`;
        const { ok, json } = await fetchJson(url, {}, 8000);
        const meta = ok ? A.steamMetaFromAppDetails(appid, json) : null;
        if (meta && meta.name) {
          Object.assign(metaByAppid[appid], { name: meta.name,
            type: meta.type || '', isDlc: Boolean(meta.isDlc),
            parentAppid: meta.parentAppid || '',
            headerImage: meta.headerImage || meta.header || '',
            capsuleImage: meta.capsuleImage || '',
            capsuleImageV5: meta.capsuleImageV5 || '',
            iconUrl: meta.iconUrl || '', description: meta.description || '' });
          store.steamMeta[appid] = { ...meta, header: meta.headerImage || meta.header || '' };
        } else if (meta && meta.notFound) {
          store.steamMeta[appid] = { notFound: true, failedAt: meta.failedAt || Date.now() };
          if (!metaByAppid[appid].type) metaByAppid[appid].type = 'game';
        } else if (!metaByAppid[appid].name) {
          store.steamMeta[appid] = { failedAt: Date.now() };
        }
      }));
      // Conjunto já completo e estável desde o 1º lote (provisório com
      // nome honesto); cada lote só enriquece nome/tipo/arte.
      store.accountGames.steam = A.replaceAccountGames(
        store.accountGames.steam, A.steamAccountGames(appids, metaByAppid)).games;
      rebuildGames(); notify(); // grava no fim (finally/commit)
    }
    store.accountGames.steam = A.replaceAccountGames(
      store.accountGames.steam, A.steamAccountGames(appids, metaByAppid)).games;
    scheduleSteamNameRetry(plan);
    // Resumo de conquistas da página alimenta o card quando ainda não há
    // lista detalhada salva.
    for (const g of pageGames) {
      const total = Number(g && g.achievementsTotal || 0);
      if (!g || !g.appid || !total) continue;
      const id = `steam:${g.appid}`;
      const existing = store.achievements[id];
      if (!existing || !(existing.list && existing.list.length)) {
        store.achievements[id] = { unlocked: Number(g.achievementsUnlocked || 0),
          total, list: [], at: new Date().toISOString(),
          source: 'steam-summary', summaryOnly: true };
      }
    }
    // Persona pelo XML público do perfil (sem sessão, sem chave).
    if (st.steamId) {
      try {
        const { ok, text } = await fetchJson(
          `https://steamcommunity.com/profiles/${st.steamId}/?xml=1`, {}, 10000);
        const profile = ok ? A.parseSteamProfileXml(text) : null;
        if (profile && profile.personaName) st.personaName = profile.personaName;
        if (profile && profile.steamId) st.steamId = String(profile.steamId);
      } catch { /* persona é enfeite: sync já valeu */ }
    }
    st.connected = true;
    st.lastSync = Date.now();
    st.error = '';
  } catch (e) {
    st.error = A.classifySteamError({ status: e.status, error: e }).message;
    console.log('[steam] sync falhou:', e.message);
  } finally {
    accountSyncing.steam = false;
    commit();
  }
}
// Janela curta na mesma partição p/ a sessão da Steam Community
// existir (conquistas). Se já estiver logado, redireciona p/ fora do
// login e fecha sozinha; se pedir login, o Erik entra na página
// oficial — senha nunca passa pelo app. Timeout p/ não travar.
function warmSteamCommunitySession() {
  return new Promise(resolve => {
    const win = new BrowserWindow({ width: 560, height: 760,
      title: 'Entrar na Steam Community', autoHideMenuBar: true,
      parent: mainWin || undefined,
      webPreferences: { partition: STEAM_PARTITION,
        contextIsolation: true, nodeIntegration: false } });
    let done = false;
    const finish = () => {
      if (done) return; done = true;
      clearInterval(poll); clearTimeout(limit);
      if (!win.isDestroyed()) win.close();
      resolve();
    };
    const check = () => {
      if (done || win.isDestroyed()) return;
      const url = win.webContents.getURL();
      if (/^https:\/\/steamcommunity\.com\//.test(url) && !isSteamLoginUrl(url)) finish();
    };
    const poll = setInterval(check, 700);
    const limit = setTimeout(finish, 90000);
    win.webContents.on('did-navigate', check);
    win.webContents.on('did-finish-load', check);
    win.on('closed', finish);
    win.loadURL(A.steamCommunityLoginUrl()).catch(() => {});
  });
}
function connectSteam() {
  if (steamConnectPromise) return steamConnectPromise;
  steamConnectPromise = doConnectSteam().finally(() => { steamConnectPromise = null; });
  return steamConnectPromise;
}
async function doConnectSteam() {
  const st = store.accounts.steam;
  // Sempre abre o login oficial: sem sessão na partição não há biblioteca,
  // e já logado a página redireciona p/ fora de /login e fecha rápido.
  const loggedIn = await new Promise(resolve => {
    const win = new BrowserWindow({ width: 560, height: 760, title: 'Entrar na Steam',
      autoHideMenuBar: true, parent: mainWin || undefined,
      webPreferences: { partition: STEAM_PARTITION,
        contextIsolation: true, nodeIntegration: false } });
    let done = false, checking = false;
    const finish = value => {
      if (done) return;
      done = true;
      clearInterval(poll);
      if (!win.isDestroyed()) win.close();
      resolve(value);
    };
    // Login concluído = cookie steamLoginSecure presente E navegação p/
    // fora de /login (cookie velho parado na tela de login não conta).
    const check = async () => {
      if (done || checking || win.isDestroyed()) return;
      checking = true;
      try {
        const url = win.webContents.getURL();
        if (/^https?:\/\//.test(url) && !isSteamLoginUrl(url)) {
          const cookie = await steamCookie();
          if (cookie.hasCookie) finish(true);
        }
      } catch { /* janela fechando */ } finally { checking = false; }
    };
    const poll = setInterval(check, 700);
    win.webContents.on('did-navigate', check);
    win.webContents.on('did-finish-load', check);
    win.on('closed', async () => {
      // Fechou na mão: se já havia cookie, o sync valida a sessão de
      // verdade (expirada vira erro honesto, sem apagar a biblioteca).
      const cookie = await steamCookie().catch(() => ({ hasCookie: false }));
      finish(Boolean(cookie.hasCookie));
    });
    win.loadURL(STEAM_LOGIN_URL).catch(() => {});
  });
  if (!loggedIn) {
    st.error = 'Login da Steam cancelado ou não concluído.';
    saveStore(); notify(); return accountsState();
  }
  const cookie = await steamCookie();
  Object.assign(st, { connected: true, manualOff: false, error: '',
    steamId: cookie.steamId || st.steamId || '' });
  saveStore(); notify();
  // Biblioteca vem da loja, conquistas são da Community — sessões
  // separadas na mesma partição. Abre o login oficial da Community uma
  // vez (já logado, redireciona e fecha rápido) p/ criar essa sessão.
  await warmSteamCommunitySession().catch(() => {});
  await syncSteam();
  return accountsState();
}
async function disconnectSteam() {
  const ses = steamSession();
  if (ses) {
    try { await ses.clearStorageData(); } catch { /* segue limpando o resto */ }
    try { await ses.clearCache(); } catch { /* idem */ }
  }
  store.accounts.steam = { connected: false, steamId: '', personaName: '',
    lastSync: null, error: '', manualOff: true };
  store.accountGames.steam = [];
  commit();
  return publicState();
}
// Token Epic só local: safeStorage (criptografia do SO) quando disponível.
function saveEpicAuth(tok) {
  const json = JSON.stringify(tok);
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      store.epicAuth = 'enc:' + safeStorage.encryptString(json).toString('base64');
      return;
    }
  } catch {}
  console.log('[epic] safeStorage indisponível: token salvo só neste PC, sem criptografia do SO.');
  store.epicAuth = 'plain:' + Buffer.from(json, 'utf8').toString('base64');
}
function loadEpicAuth() {
  try {
    if (store.epicAuth.startsWith('enc:')) {
      return JSON.parse(safeStorage.decryptString(Buffer.from(store.epicAuth.slice(4), 'base64')));
    }
    if (store.epicAuth.startsWith('plain:')) {
      return JSON.parse(Buffer.from(store.epicAuth.slice(6), 'base64').toString('utf8'));
    }
  } catch {}
  return null;
}
async function epicTokenRequest(params) {
  const basic = Buffer.from(`${A.EPIC_CLIENT_ID}:${A.EPIC_CLIENT_SECRET}`).toString('base64');
  return fetchJson(A.EPIC_TOKEN_URL, { method: 'POST',
    body: new URLSearchParams({ ...params, token_type: 'eg1' }),
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': A.EPIC_UA } }, 20000);
}
async function ensureEpicToken(forceRefresh = false) {
  const tok = loadEpicAuth();
  if (!tok) return null;
  const state = A.epicTokenState(tok);
  if (state.valid && !forceRefresh) return tok;
  if (!tok.refreshToken) {
    if (forceRefresh) throw Object.assign(new Error('sem refresh'), { status: 401, phase: 'token' });
    return state.valid ? tok : null;
  }
  const { ok, status, json } = await epicTokenRequest(
    { grant_type: 'refresh_token', refresh_token: tok.refreshToken })
    .catch(e => { e.phase = 'token'; throw e; });
  const fresh = ok ? A.parseEpicToken(json) : null;
  // mergeEpicToken: refresh pode omitir refresh_token/displayName —
  // salvar cru apagava a sessão e o sync seguinte morria (v0.4.8).
  const merged = fresh ? A.mergeEpicToken(tok, fresh) : null;
  if (!merged) throw Object.assign(new Error('refresh'), { status: status || 401, json, phase: 'token' });
  saveEpicAuth(merged); saveStore();
  return merged;
}
function syncEpic() {
  if (epicSyncPromise) return epicSyncPromise;
  epicSyncPromise = doSyncEpic().finally(() => { epicSyncPromise = null; });
  return epicSyncPromise;
}
async function doSyncEpic() {
  const ep = store.accounts.epic;
  if (!ep.connected) return;
  accountSyncing.epic = true;
  notify();
  try {
    let tok = await ensureEpicToken();
    if (!tok || !tok.accountId) {
      throw Object.assign(new Error('sem token'), { status: 401, phase: 'token' });
    }
    const fetchPage = async (req, token) => fetchJson(
      A.epicEntitlementsUrl(token.accountId, req),
      { headers: { Authorization: `bearer ${token.accessToken}`,
        'User-Agent': A.EPIC_UA } }, 30000);
    // Paginação até o fim de verdade (v0.4.8): anda pelo rawCount,
    // respeita total e sonda página vazia — teto do servidor menor
    // que o pedido não perde mais o resto da biblioteca em silêncio.
    let pager = A.createEpicEntitlementsPager({ pageSize: 1000 });
    let req;
    let retried401 = false;
    while ((req = pager.nextRequest())) {
      let { ok, status, json } = await fetchPage(req, tok);
      if (!ok && status === 401 && !retried401) {
        // Access token "válido" recusado: um refresh antes de declarar
        // a sessão morta.
        retried401 = true;
        tok = await ensureEpicToken(true);
        ({ ok, status, json } = await fetchPage(req, tok));
      }
      if (!ok) throw Object.assign(new Error('entitlements'), { status, json });
      pager.acceptPage(json);
      const st = pager.stats();
      notify();
    }
    const stats = pager.stats();
    const ents = pager.entitlements();
    const incomplete = A.epicPaginationIncomplete(stats);
    if (incomplete) {
      // Biblioteca parcial NUNCA substitui a completa salva (antes só o
      // caso vazio era barrado e o parcial apagava o resto em silêncio).
      console.log('[epic] paginação incompleta:', JSON.stringify(stats));
      if (store.accountGames.epic.length) {
        ep.error = 'A Epic respondeu de forma incompleta agora, então mantive sua biblioteca salva. Tente sincronizar de novo em alguns minutos.';
        return;
      }
    }
    if (!ents.length && store.accountGames.epic.length) {
      ep.error = 'A Epic não devolveu jogos agora. Sua biblioteca salva foi mantida. Se persistir, conecte a conta de novo.';
      return;
    }
    // Metadados/capas do catálogo em lotes, com cache e marcador p/
    // id que o catálogo não devolve (não busca o mesmo id morto sempre).
    const headers = { Authorization: `bearer ${tok.accessToken}`, 'User-Agent': A.EPIC_UA };
    const plan = A.planEpicCatalog(ents, store.epicCatalog, { batchSize: 50 });
    let catalogError = '';
    for (const batch of plan.batches) {
      const { ok, status, json } = await fetchJson(
        A.epicCatalogBulkUrl(batch, { country: 'BR', locale: 'pt-BR' }),
        { headers }, 30000);
      if (ok && json) {
        Object.assign(store.epicCatalog, A.parseEpicCatalog(json));
        for (const id of batch) {
          if (!store.epicCatalog[id]) {
            store.epicCatalog[id] = { missing: true, at: Date.now() };
          }
        }
      } else if (!catalogError) {
        // Catálogo falho não é sync perfeito: jogos entram (nome do
        // entitlement/herdado), mas o erro exato fica no estado.
        catalogError = status
          ? `Biblioteca da Epic sincronizada, mas nomes/capas de alguns jogos não vieram agora (código: HTTP ${status}). Tente sincronizar de novo.`
          : 'Biblioteca da Epic sincronizada, mas nomes/capas de alguns jogos não vieram agora (código: rede). Tente sincronizar de novo.';
      }
    }
    store.accountGames.epic = A.replaceAccountGames(
      store.accountGames.epic, A.epicAccountGames(ents, store.epicCatalog)).games;
    ep.displayName = tok.displayName || ep.displayName;
    ep.accountId = tok.accountId || ep.accountId;
    ep.lastSync = Date.now();
    ep.error = catalogError
      || (incomplete ? 'A Epic respondeu de forma incompleta; mostrei o que veio. Tente sincronizar de novo em alguns minutos.' : '');
  } catch (e) {
    const classified = A.classifyEpicError(
      { status: e.status, json: e.json, error: e, phase: e.phase });
    if (classified.needsReconnect) ep.connected = false;
    ep.error = classified.message;
    console.log('[epic] sync falhou:', e.message, e.status || '');
  } finally {
    accountSyncing.epic = false;
    commit();
  }
}
async function connectEpic() {
  const ep = store.accounts.epic;
  const code = await authWindow(A.epicLoginUrl(), 'Entrar com a Epic', async (url, win) => {
    const fromUrl = A.extractEpicCode(url);
    if (fromUrl && /authorizationCode|code=/.test(url)) return fromUrl;
    if (url.includes('/id/api/redirect')) {
      const text = await win.webContents.executeJavaScript('document.body ? document.body.innerText : ""');
      return A.extractEpicCode(text) || null;
    }
    return null;
  });
  if (!code) {
    ep.error = 'Login da Epic cancelado ou não concluído.';
    saveStore(); notify(); return accountsState();
  }
  const { ok, status, json } = await epicTokenRequest(
    { grant_type: 'authorization_code', code });
  const tok = ok ? A.parseEpicToken(json) : null;
  if (!tok) {
    ep.error = A.classifyEpicError({ status, json, phase: 'token' }).message;
    saveStore(); notify(); return accountsState();
  }
  saveEpicAuth(tok);
  Object.assign(ep, { connected: true, displayName: tok.displayName,
    accountId: tok.accountId, error: '' });
  saveStore(); await syncEpic();
  return accountsState();
}
function disconnectEpic() {
  store.accounts.epic = { connected: false, displayName: '', accountId: '', lastSync: null, error: '' };
  store.accountGames.epic = [];
  store.epicAuth = '';
  commit();
  return publicState();
}
async function syncAccounts() {
  await Promise.allSettled([syncSteam(), syncEpic()]);
  if (refreshLocalAchievements(true)) commit();
  return publicState();
}

// Conquistas sem chave: Steam pela sessão da partição (página de stats
// da conta), jogo de fora pelos arquivos locais do emulador primeiro.
async function fetchAchievements(game) {
  const effSource = game.storeSource || game.source;
  if (effSource === 'epic') return fetchEpicAchievements();
  const appid = /^\d+$/.test(game.appid || '') ? String(game.appid) : '';
  const local = isWin ? H.readLocalAchievements(process.env, appid, game.installLocation)
    : { list: [], files: [], reason: '' };
  if (effSource === 'steam') {
    if (appid && store.accounts.steam.connected) {
      // Cache válido (sucesso 6h, erro 15min) não martela a Steam.
      const cached = store.achievements[game.id];
      if (cached && A.achievementsCacheState(cached).fresh) {
        return cached.error ? { error: cached.error } : cached;
      }
      let lastError = '';
      const urls = A.steamAchievementsUrls(store.accounts.steam.steamId, appid)
        .filter(u => u.kind !== 'defs');
      for (const { url } of urls) {
        try {
          const page = await steamFetchText(url, 20000);
          const parsed = A.parseSteamAchievementsResult(page.text,
            { status: page.status, finalUrl: page.url });
          if (parsed && !parsed.error && (parsed.list.length || parsed.summaryOnly)) {
            const list = (parsed.list || []).filter(a => a && a.name)
              .map(a => ({ name: a.name, description: a.description || '',
                achieved: Boolean(a.achieved), unlockTime: a.unlockTime || null,
                icon: a.icon || '', iconGray: a.iconGray || a.icongray || '' }));
            const result = { total: parsed.total ?? list.length,
              unlocked: parsed.unlocked ?? list.filter(a => a.achieved).length,
              list, at: new Date().toISOString(), source: 'steam',
              summaryOnly: Boolean(parsed.summaryOnly && !list.length) };
            store.achievements[game.id] = result; saveStore(); notify();
            return result;
          }
          if (parsed && parsed.error) lastError = parsed.error;
          // login-required não melhora tentando a próxima URL da
          // Community; private/no-achievements também são definitivos.
          if (parsed && ['login-required', 'private-profile', 'no-achievements']
              .includes(parsed.errorCode)) break;
        } catch (e) { console.log('[steam] conquistas indisponíveis:', e.message); }
      }
      if (local.list.length) return localAchievementsResult(game, local.list);
      const error = lastError
        || 'Não consegui ler as conquistas na Steam agora. Tente de novo em alguns minutos.';
      store.achievements[game.id] = { error, at: new Date().toISOString(),
        list: [], unlocked: 0, total: 0, source: 'steam' };
      saveStore(); notify();
      return { error };
    }
    if (local.list.length) return localAchievementsResult(game, local.list);
    return { error: 'Conecte a Steam nas configurações — é só clicar e entrar na página oficial. Nunca pedimos sua senha no app.' };
  }
  if (local.list.length) return localAchievementsResult(game, local.list);
  return { error: local.reason
    || 'Nenhum arquivo de conquistas achado. Se o emulador não grava conquistas em arquivo, não há o que mostrar.' };
}
async function localAchievementsResult(game, localList) {
  const appid = /^\d+$/.test(game.appid || '') ? String(game.appid) : '';
  const { defList } = appid ? await fetchSteamAchievementDefs(appid) : { defList: [] };
  // Cruza desbloqueadas locais com o schema completo (total real,
  // bloqueadas com ícone). Sem schema: total null, nunca 13/13.
  const merged = H.mergeSchemaWithLocal(defList || [], localList);
  const result = { total: merged.total, totalKnown: merged.totalKnown,
    unlocked: merged.unlocked, list: merged.list,
    at: new Date().toISOString(), source: 'local' };
  store.localAch[game.id] = { unlocked: result.unlocked, total: result.total,
    totalKnown: result.totalKnown, at: result.at };
  saveStore(); notify();
  return result;
}
// A Epic não expõe conquistas do jogador por API confiável p/ o
// cliente do launcher (exige deployment/productUserId do jogo): erro
// honesto apontando o overlay dela, sem inventar dado.
function fetchEpicAchievements() {
  return { error: 'A Epic não expõe suas conquistas por API confiável. Veja no launcher da Epic (Shift+F3 no jogo).' };
}

// ---------- IPC ----------
ipcMain.handle('state:get', () => publicState());
ipcMain.handle('update:get', () => updateState);
ipcMain.handle('update:check', () => checkForUpdates());
ipcMain.handle('update:install', () => applyPendingUpdate());
ipcMain.handle('library:rescan', () => libraryRescan());
ipcMain.handle('account:steam-connect', () => connectSteam());
ipcMain.handle('account:steam-disconnect', () => disconnectSteam());
ipcMain.handle('account:epic-connect', () => connectEpic());
ipcMain.handle('account:epic-disconnect', () => disconnectEpic());
ipcMain.handle('account:sync', () => syncAccounts());
ipcMain.handle('game:favorite', (_e, id) => {
  store.favorites = store.favorites.includes(id) ? store.favorites.filter(f => f !== id) : [...store.favorites, id];
  saveStore(); return publicState();
});
ipcMain.handle('game:add-manual', async () => {
  const res = await dialog.showOpenDialog(mainWin, { title: 'Escolha o executável do jogo',
    filters: [{ name: 'Executável do Windows', extensions: ['exe'] }], properties: ['openFile'] });
  if (res.canceled || !res.filePaths[0]) return publicState();
  const exe = res.filePaths[0];
  const name = path.basename(exe, path.extname(exe)).replace(/[-_]+/g, ' ').trim() || 'Jogo manual';
  const id = `manual:${exe.toLowerCase()}`;
  store.removedGames = store.removedGames.filter(r => r.id !== id
    && r.path !== path.dirname(exe).toLowerCase());
  if (!store.manualGames.some(g => g.id === id)) {
    const game = { id, source: 'manual', appid: '', name, executable: exe, installed: true,
      accountPlaytimeMinutes: null, installLocation: path.dirname(exe),
      launchUri: '', cover: '', header: '', hero: '', capsule: '', logo: '' };
    await findSteamArt(game).catch(() => {});
    store.manualGames.push(game);
  }
  saveStore(); rebuildGames(); notify();
  return publicState();
});
// Pasta de jogos escolhida pelo usuário: fica salva e é varrida em toda
// atualização da biblioteca (saída garantida p/ jogos do Hydra etc.).
ipcMain.handle('game:add-folder', async () => {
  const res = await dialog.showOpenDialog(mainWin, {
    title: 'Escolha a pasta onde seus jogos estão',
    properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths[0]) return publicState();
  const folder = res.filePaths[0];
  if (!(store.gameFolders || []).some(p =>
    p.toLowerCase() === folder.toLowerCase())) {
    store.gameFolders = [...(store.gameFolders || []), folder];
    saveStore();
  }
  return libraryRescan();
});
ipcMain.handle('game:remove-folder', async (_e, folder) => {
  store.gameFolders = (store.gameFolders || [])
    .filter(p => p.toLowerCase() !== String(folder || '').toLowerCase());
  saveStore();
  return libraryRescan();
});
function removeGame(id) {
  const game = games.find(g => g.id === id);
  if (game) {
    const key = S.removedKey(game);
    if (!store.removedGames.some(r => r.id === key.id)) store.removedGames.push(key);
  }
  store.manualGames = store.manualGames.filter(g => g.id !== id);
  store.scanGames = store.scanGames.filter(g => g.id !== id);
  saveStore(); rebuildGames(); notify();
  return publicState();
}
ipcMain.handle('game:remove', (_e, id) => removeGame(id));
ipcMain.handle('game:set-cover', async (_e, id) => {
  const res = await dialog.showOpenDialog(mainWin, { title: 'Escolha a capa do jogo',
    filters: [{ name: 'Imagem', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    properties: ['openFile'] });
  if (!res.canceled && res.filePaths[0]) {
    store.customCovers[id] = res.filePaths[0];
    saveStore(); notify();
  }
  return publicState();
});
ipcMain.handle('game:install', async (_e, id) => {
  const game = games.find(g => g.id === id);
  if (!game) throw new Error('Jogo não encontrado. Atualize a biblioteca.');
  const effSource = game.storeSource || game.source;
  if (effSource === 'steam' && game.appid) {
    await shell.openExternal(`steam://install/${game.appid}`);
  } else if (effSource === 'epic' && game.namespace && game.catalogItemId && game.appid) {
    const target = [game.namespace, game.catalogItemId, game.appid].map(encodeURIComponent).join('%3A');
    await shell.openExternal(`com.epicgames.launcher://apps/${target}?action=install`);
  } else if (game.storeUrl || game.url) {
    // Owned via catálogo (Epic/GOG): abre a página da loja.
    await shell.openExternal(game.storeUrl || game.url);
  } else if (effSource === 'epic') {
    await shell.openExternal('com.epicgames.launcher://apps/');
  } else throw new Error('Instalação automática só para jogos da Steam/Epic.');
  return publicState();
});
ipcMain.handle('settings:save', (_e, s) => {
  store.settings = normalizeSettings(s, getSettings());
  saveStore();
  applySettings();
  notify();
  return publicState();
});

// ---------- Elevação FPS ----------
// Elevação SÓ a pedido do usuário (nunca sozinha): um ajudante
// desacoplado espera este processo sair (libera a trava de instância
// única) e relança o exe com -Verb RunAs (UAC). Se o usuário cancelar
// o UAC, o launcher fica fechado e é só abrir de novo — por isso a
// mensagem avisa antes. Em dev não faz sentido (exe é o Electron cru).
ipcMain.handle('fps:request-elevation', async () => {
  if (!isWin || !app.isPackaged) {
    return { ok: false, message: 'Reabrir como administrador só funciona na versão instalada do launcher.' };
  }
  const script = [
    `$p = Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue`,
    'if ($p) { $p.WaitForExit() }',
    `Start-Process -FilePath '${process.execPath.replace(/'/g, "''")}' -Verb RunAs`,
  ].join('; ');
  try {
    const child = spawn('powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  } catch (e) {
    return { ok: false, message: `Não consegui pedir a elevação: ${e.message}` };
  }
  setTimeout(() => { shutdownApp(); app.exit(0); }, 400);
  return { ok: true, message: 'Reabrindo o launcher como administrador… aceite o aviso do Windows (UAC). Se cancelar, abra o launcher de novo normalmente.' };
});
ipcMain.handle('game:launch', async (_e, id) => {
  const game = games.find(g => g.id === id);
  if (!game) throw new Error('Jogo não encontrado. Atualize a biblioteca.');
  if (!game.installed) throw new Error('Este jogo não está instalado. Use o botão Instalar.');
  // Baseline de PIDs antes de lançar: processo novo depois do clique é
  // um dos sinais p/ achar o jogo (launcher/anticheat/exe fora da
  // pasta). Timeout curto p/ não atrasar o clique; sem baseline, os
  // outros sinais ainda valem.
  const before = isWin
    ? await listProcessesDetailed(2500).catch(() => null) : null;
  const baseline = before && before.known ? snapshotPids(before.processes) : null;
  if ((game.source === 'manual' || game.source === 'scan' || !game.launchUri) && game.executable) {
    const child = spawn(game.executable, [], { cwd: path.dirname(game.executable), windowsHide: false });
    beginSession(game, child.pid, baseline);
    // Exit do processo lançado NÃO encerra a sessão: pode ser um stub/
    // launcher que abre o jogo de verdade. Quem encerra é o polling.
    child.on('exit', () => { console.log('[sessão] processo inicial fechou; polling decide o fim.'); });
    child.on('error', e => { if (activeSession && activeSession.gameId === game.id) {
      activeSession.fpsError = `Não foi possível abrir o jogo: ${e.message}`; finishSession('notfound'); } });
  } else if (game.launchUri) {
    await shell.openExternal(game.launchUri);
    beginSession(game, null, baseline);
  } else throw new Error('Não há forma de abrir este jogo.');
  if (mainWin && getSettings().minimizeOnLaunch) mainWin.minimize();
  return publicState();
});
ipcMain.handle('game:achievements', async (_e, id) => {
  const game = games.find(g => g.id === id);
  if (!game) return { error: 'Jogo não encontrado. Atualize a biblioteca.' };
  return fetchAchievements(game);
});
ipcMain.handle('game:requirements', async (_e, id) => {
  const game = games.find(g => g.id === id);
  if (!game) return { error: 'Jogo não encontrado. Atualize a biblioteca.' };
  const appid = /^\d+$/.test(String(game.appid || '')) ? String(game.appid) : '';
  if ((game.storeSource || game.source) !== 'steam' || !appid) return { available: false, reason: 'Requisitos oficiais indisponíveis para esta origem.' };
  try {
    const url = `https://store.steampowered.com/api/appdetails?appids=${appid}&cc=br&l=portuguese`;
    const { ok, json } = await fetchJson(url, {}, 12000);
    const node = ok && json && (json[appid] || json[Number(appid)]);
    const data = node && node.success ? node.data : null;
    const pc = data && data.pc_requirements || {};
    const minimum = typeof pc.minimum === 'string' ? pc.minimum : '';
    const recommended = typeof pc.recommended === 'string' ? pc.recommended : '';
    if (!minimum && !recommended) return { available: false, reason: 'A loja não publicou requisitos para este jogo.' };
    const cpus = os.cpus();
    let gpu = [];
    if (isWin) gpu = await new Promise(resolve => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name) -join "|"'], { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 }, (_err, stdout) => resolve(String(stdout || '').split('|').map(x => x.trim()).filter(Boolean))));
    const ramGb = Math.round(os.totalmem() / (1024 ** 3) * 10) / 10;
    const match = minimum.match(/(\d+(?:[.,]\d+)?)\s*(GB|MB)\s*(?:of\s+)?(?:RAM|memory)/i) || minimum.match(/(?:RAM|memory)[^\d]{0,20}(\d+(?:[.,]\d+)?)\s*(GB|MB)/i);
    const minRamGb = match ? Number(match[1].replace(',', '.')) / (/MB/i.test(match[2]) ? 1024 : 1) : null;
    return { available: true, name: String(data.name || game.name || ''), minimum, recommended,
      system: { cpu: cpus[0]?.model || 'Desconhecida', cores: cpus.length, ramGb, os: `${process.platform} ${os.release()}`, gpu },
      ram: { minimumGb: minRamGb, actualGb: ramGb, status: minRamGb == null ? 'unknown' : ramGb < minRamGb ? 'below' : 'meets' } };
  } catch (e) { return { error: e.message || 'Não foi possível buscar os requisitos agora.' }; }
});

// Instância única, como Steam/Epic: abrir de novo só traz a janela
// existente para a frente. O aplicador de atualização espera o processo
// antigo encerrar antes de relançar, então a trava não bloqueia a
// reabertura pós-atualização.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (!quitting) showMainWindow(); });
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  cleanupStaleUpdatePayloads();
  readStartupUpdateResult();
  loadStore();
  rebuildGames(); // biblioteca salva aparece na hora
  applySettings();
  createMainWindow();
  createOverlayWindow();
  registerOverlayHotkey();
  if (app.isPackaged) setTimeout(() => { checkForUpdates(); }, 3000);
  // Varredura completa + sync das contas sem travar a abertura.
  setTimeout(() => { libraryRescan().catch(e => { console.log('[scan] inicial falhou:', e.message); }); }, 800);
  // Sync automática das contas enquanto o launcher estiver aberto
  // (v0.4.8): abrir já sincroniza (libraryRescan acima) e depois a
  // cada 30 min, sem precisar apertar botão. Silenciosa em falha.
  const autoSyncTimer = setInterval(() => {
    if (store.accounts.steam.connected || store.accounts.epic.connected) {
      syncAccounts().catch(e => { console.log('[contas] sync automática falhou:', e.message); });
    }
    // Nomes de instalados que falharam antes completam sem rescan manual.
    enrichSteamNames(localGames)
      .then(changed => { if (changed) commit(); })
      .catch(() => {});
  }, 30 * 60 * 1000);
  if (autoSyncTimer.unref) autoSyncTimer.unref();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});
app.on('before-quit', () => shutdownApp());
app.on('will-quit', () => shutdownApp());
app.on('window-all-closed', () => {
  // Com closeToTray a janela principal só esconde (não fecha), então
  // chegar aqui sem tray é saída; com tray, Sair passa por app.quit().
  if (process.platform !== 'darwin' && !getSettings().closeToTray) app.quit();
});
