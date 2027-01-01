// v0.5.2: IPC novos do main (catálogo/adquirido/caminho/detalhes) e
// preload, com Electron e as libs novas stubados — o que se testa
// aqui é a cola do main, não as libs (cada uma tem seu teste).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lume-v052-'));
const handlers = new Map();
const invokeCalls = [];
let dialogResult = { canceled: true, filePaths: [] };
let exposedApi = null;
let detailsCalls = 0;

const electronStub = {
  app: {
    isPackaged: false,
    getVersion: () => '0.5.2',
    getPath: () => userData,
    requestSingleInstanceLock: () => true,
    on: () => {},
    whenReady: () => new Promise(() => {}), // startup não roda no teste
    quit: () => {}, exit: () => {},
    setLoginItemSettings: () => {},
    getFileIcon: async () => null,
  },
  BrowserWindow: class {
    constructor() { this.webContents = { send: () => {}, on: () => {} }; }
    loadFile() {} on() {} hide() {} show() {} focus() {}
    isDestroyed() { return false; } isVisible() { return false; }
    isMinimized() { return false; } restore() {} minimize() {}
    setAlwaysOnTop() {} setIgnoreMouseEvents() {} destroy() {}
    static getAllWindows() { return []; }
  },
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
  ipcRenderer: { invoke: (channel, ...args) => {
    invokeCalls.push([channel, ...args]); return Promise.resolve(null);
  }, on: () => {} },
  contextBridge: { exposeInMainWorld: (_name, api) => { exposedApi = api; } },
  dialog: { showOpenDialog: async () => dialogResult },
  shell: { openExternal: async () => {} },
  globalShortcut: { register: () => true, unregisterAll: () => {} },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0 } }) },
  net: {},
  safeStorage: { isEncryptionAvailable: () => false },
  session: { fromPartition: () => ({}) },
  Tray: class { setToolTip() {} setContextMenu() {} on() {} destroy() {} },
  Menu: { buildFromTemplate: () => ({}) },
  nativeImage: { createEmpty: () => ({}) },
};

const catalogResult = { id: 'steam:123', source: 'steam', appid: '123',
  name: 'Jogo Teste', cover: 'c.jpg', header: '', hero: '', icon: '',
  price: { currency: 'BRL', final: 10, initial: 20, discountPercent: 50 },
  onSale: true, url: 'https://store.steampowered.com/app/123/' };
const libStubs = {
  catalog: { searchCatalog: async () => ({
    results: [catalogResult,
      { id: 'gog:9', source: 'gog', name: 'Outro Jogo', cover: '',
        price: null, onSale: false, url: 'https://www.gog.com/pt/game/outro' }],
    errors: [] }) },
  details: { fetchGameDetails: async () => {
    detailsCalls += 1;
    return { details: { appid: '123', name: 'Jogo Teste',
      screenshots: ['s.jpg'], sizeBytes: 123456,
      requirements: { minimum: { ramGB: 8 }, recommended: null } },
      reason: null };
  } },
  sysinfo: { POWERSHELL_PC_INFO: 'fake',
    parsePcInfo: () => ({ cpu: 'CPU', gpu: 'GPU', ramGB: 16, freeGB: 100,
      os: 'Windows 11' }),
    evaluateRequirements: () => ({ verdict: 'roda', checks: [] }) },
  external: { matchExternalGame: () => [],
    nextExternalState: (prev) => ({ state: prev || { sessions: {} },
      started: [], ended: [], active: [] }) },
};

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return electronStub;
  const m = String(request).match(/lib\/(catalog|details|sysinfo|external)$/);
  if (m) return libStubs[m[1]];
  return originalLoad.call(this, request, ...rest);
};
// isWin é lido na carga do main; fingir Windows p/ o caminho de PC
// info rodar (powershell falha, parsePcInfo stubado responde).
const platformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
Object.defineProperty(process, 'platform', { value: 'win32' });
require('../src/main');
require('../src/preload');
Object.defineProperty(process, 'platform', platformDesc);

const call = (channel, ...args) => handlers.get(channel)({}, ...args);

test('preload expõe os métodos novos nos canais certos', async () => {
  for (const name of ['searchCatalog', 'markOwned', 'setGamePath',
    'fetchGameDetails']) {
    assert.equal(typeof exposedApi[name], 'function', name);
  }
  await exposedApi.searchCatalog('jogo');
  await exposedApi.markOwned(catalogResult);
  await exposedApi.setGamePath('steam:123');
  await exposedApi.fetchGameDetails('steam:123');
  assert.deepEqual(invokeCalls.map(c => c[0]),
    ['catalog:search', 'game:mark-owned', 'game:set-path', 'game:details']);
});

test('settings: watchExternalGames ligado por padrão e desliga salvando', async () => {
  const state = await call('state:get');
  assert.equal(state.settings.watchExternalGames, true);
  const saved = await call('settings:save', { watchExternalGames: false });
  assert.equal(saved.settings.watchExternalGames, false);
  const back = await call('settings:save', { watchExternalGames: true });
  assert.equal(back.settings.watchExternalGames, true);
});

test('mark-owned: entra na biblioteca owned, não instalado, sem launchUri', async () => {
  const state = await call('game:mark-owned', catalogResult);
  const game = state.games.find(g => g.id === 'steam:123');
  assert.ok(game, 'jogo adquirido na biblioteca');
  assert.equal(game.owned, true);
  assert.equal(game.installed, false);
  assert.equal(game.source, 'steam');
  assert.equal(game.launchUri || '', '');
  assert.equal(game.storeUrl, catalogResult.url);
});

test('catalog:search marca owned/gameId cruzando com a biblioteca', async () => {
  const out = await call('catalog:search', 'jogo');
  const [steam, gog] = out.results;
  assert.equal(steam.owned, true);
  assert.equal(steam.gameId, 'steam:123');
  assert.equal(steam.installed, false);
  assert.equal(gog.owned, false);
  assert.equal(gog.gameId, null);
  assert.deepEqual(out.errors, []);
});

test('set-path grava exePath/installDir e remarcar não perde o caminho', async () => {
  const exe = path.join(userData, 'JogoTeste', 'jogo.exe');
  dialogResult = { canceled: false, filePaths: [exe] };
  const state = await call('game:set-path', 'steam:123');
  const game = state.games.find(g => g.id === 'steam:123');
  assert.equal(game.installed, true);
  assert.equal(game.exePath, exe);
  assert.equal(game.executable, exe);
  assert.equal(game.installDir, path.dirname(exe));
  const again = await call('game:mark-owned', catalogResult);
  const kept = again.games.find(g => g.id === 'steam:123');
  assert.equal(kept.installed, true);
  assert.equal(kept.exePath, exe);
  // Cancelar o dialog não muda nada.
  dialogResult = { canceled: true, filePaths: [] };
  const canceled = await call('game:set-path', 'steam:123');
  assert.equal(canceled.games.find(g => g.id === 'steam:123').exePath, exe);
});

test('game:details: cache em disco, PC info e avaliação', async () => {
  const first = await call('game:details', 'steam:123');
  assert.equal(first.details.name, 'Jogo Teste');
  assert.equal(first.details.sizeBytes, 123456);
  assert.equal(first.pc.ramGB, 16);
  assert.equal(first.evaluation.verdict, 'roda');
  assert.equal(first.error, null);
  const second = await call('game:details', 'steam:123');
  assert.equal(second.details.name, 'Jogo Teste');
  assert.equal(detailsCalls, 1, 'segunda chamada vem do cache');
  const missing = await call('game:details', 'nao-existe');
  assert.equal(missing.details, null);
  assert.match(missing.error, /não encontrado/i);
});

test('conquistas: formato estendido mesmo no erro (sets null)', async () => {
  const res = await call('game:achievements', 'steam:123');
  assert.equal(res.sets, null);
  assert.deepEqual(res.achievements, []);
  assert.ok(res.error, 'erro honesto sem conta conectada');
});
