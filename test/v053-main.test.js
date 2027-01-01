// v0.5.3 (frente main): vitrine da Loja, preços nas outras lojas,
// horas da conta separadas, conquistas (regressão do cache de resumo
// que escondia os cards) e overlay detalhado. Electron stubado; rede
// roteada p/ fixtures — catálogo/conquistas/contas são as libs reais.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const fx = name => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lume-v053-'));
const handlers = new Map();
const invokeCalls = [];
let dialogResult = { canceled: true, filePaths: [] };
let exposedApi = null;
let statsCalls = 0;

const summaryHtml = '<html><body><div>2 of 5 achievements earned</div></body></html>';
const steamSessionStub = {
  cookies: { get: async () => [{ value: '76561198000000000%7C%7Ctoken' }] },
  clearStorageData: async () => {}, clearCache: async () => {},
  fetch: async url => {
    const text = url.includes('dynamicstore')
      ? JSON.stringify({ rgOwnedApps: [1145360] })
      : url.includes('/my/games')
        ? '<script>var rgGames = [{"appid":1145360,"name":"Hades",'
          + '"playtime_forever":600,"rtime_last_played":1798000000,'
          + '"achievements":{"unlocked":2,"total":5}}];</script>'
        : (statsCalls += 1, summaryHtml);
    return { ok: true, status: 200, url, text: async () => text };
  },
};
const electronStub = {
  app: {
    isPackaged: false, getVersion: () => '0.5.3',
    getPath: () => userData, requestSingleInstanceLock: () => true,
    on: () => {}, whenReady: () => new Promise(() => {}),
    quit: () => {}, exit: () => {}, setLoginItemSettings: () => {},
    getFileIcon: async () => null,
  },
  BrowserWindow: class {
    constructor() {
      this.url = '';
      this.webContents = { send: () => {}, on: () => {},
        getURL: () => this.url };
    }
    loadFile() {}
    loadURL(url) {
      // Login oficial já concluído: redireciona p/ fora do /login.
      this.url = String(url).includes('steamcommunity')
        ? 'https://steamcommunity.com/' : 'https://store.steampowered.com/';
      return Promise.resolve();
    }
    on() {} close() {} hide() {} show() {} showInactive() {}
    focus() {} moveTop() {} setBounds() {}
    isDestroyed() { return false; } isVisible() { return false; }
    isMinimized() { return false; } restore() {} minimize() {}
    setAlwaysOnTop() {} setIgnoreMouseEvents() {} setFocusable() {}
    destroy() {}
    static getAllWindows() { return []; }
  },
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
  ipcRenderer: { invoke: (channel, ...args) => {
    invokeCalls.push([channel, ...args]); return Promise.resolve(null);
  }, on: () => {} },
  contextBridge: { exposeInMainWorld: (_n, api) => { exposedApi = api; } },
  dialog: { showOpenDialog: async () => dialogResult },
  shell: { openExternal: async () => {} },
  globalShortcut: { register: () => true, isRegistered: () => true,
    unregisterAll: () => {} },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0 } }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0 } }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
  net: {},
  safeStorage: { isEncryptionAvailable: () => false },
  session: { fromPartition: () => steamSessionStub },
  Tray: class { setToolTip() {} setContextMenu() {} on() {} destroy() {} },
  Menu: { buildFromTemplate: () => ({}) },
  nativeImage: { createEmpty: () => ({}) },
};
const libStubs = {
  details: { fetchGameDetails: async game => ({
    details: { appid: String(game.appid || ''), name: game.name,
      genres: ['Ação'], screenshots: [], sizeBytes: null,
      requirements: { minimum: { ramGB: 8 }, recommended: null } },
    reason: null }) },
  sysinfo: { POWERSHELL_PC_INFO: 'fake',
    parsePcInfo: () => ({ cpu: 'CPU', gpu: 'GPU', ramGB: 16,
      freeGB: 100, os: 'Windows 11' }),
    evaluateRequirements: () => ({ verdict: 'roda', checks: [] }) },
  external: { matchExternalGame: () => [],
    nextExternalState: prev => ({ state: prev || { sessions: {} },
      started: [], ended: [], active: [] }) },
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return electronStub;
  const m = String(request).match(/lib\/(details|sysinfo|external)$/);
  if (m) return libStubs[m[1]];
  return originalLoad.call(this, request, ...rest);
};
// Rede pública roteada por URL p/ as fixtures das lojas/schema.
global.fetch = async url => {
  const u = String(url);
  const text = u.includes('featuredcategories') ? fx('storehome-featured.json')
    : u.includes('storesearch') ? fx('catalog-steam-search.json')
    : u.includes('appdetails') ? fx('catalog-steam-prices.json')
    : u.includes('epicgames.com/graphql') ? fx('catalog-epic-search.json')
    : u.includes('catalog.gog.com') ? fx('catalog-gog-search.json')
    : u.includes('steamcommunity.com/stats')
      || u.includes('steamcommunity.com/app/')
      ? fx('steam-achievements-schema.html')
    : u.includes('?xml=1')
      ? '<profile><steamID64>76561198000000000</steamID64>'
        + '<steamID>Erik</steamID></profile>'
    : '{}';
  return { ok: true, status: 200, url: u, text: async () => text };
};
const platformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
Object.defineProperty(process, 'platform', { value: 'win32' });
require('../src/main');
require('../src/preload');
Object.defineProperty(process, 'platform', platformDesc);

const call = (channel, ...args) => handlers.get(channel)({}, ...args);
const Metrics = require('../src/lib/metrics');

test('metrics: parse com/sem fontes, nvidia-smi vence, null honesto', () => {
  const cases = JSON.parse(fx('metrics-cases.json'));
  assert.deepEqual(Metrics.parseMetrics(cases.completo), {
    cpuPercent: 37.3, cpuProcessPercent: 18, gpuPercent: 82,
    ramUsedGb: 11.23, ramTotalGb: 15.87, vramUsedGb: 5.5,
    vramTotalGb: 8, cpuTempC: 71, gpuTempC: null });
  const nv = Metrics.parseMetrics(JSON.stringify(cases.comNvidia));
  assert.equal(nv.gpuPercent, 91);
  assert.equal(nv.vramUsedGb, 6);
  assert.equal(nv.vramTotalGb, 8);
  assert.equal(nv.gpuTempC, 67);
  assert.deepEqual(Metrics.parseMetrics(cases.semFontes),
    Metrics.EMPTY_METRICS);
  assert.deepEqual(Metrics.parseMetrics('lixo'), Metrics.EMPTY_METRICS);
  const fora = Metrics.parseMetrics(cases.foraDaFaixa);
  assert.equal(fora.cpuPercent, 100);
  assert.equal(fora.cpuProcessPercent, 0);
  assert.equal(fora.gpuPercent, 88.5);
  assert.equal(fora.ramUsedGb, 16);
  assert.equal(fora.vramUsedGb, 8);
  assert.equal(fora.cpuTempC, null);
  assert.equal(fora.gpuTempC, null);
  const script = Metrics.buildMetricsScript({ pid: 42, parentPid: 7 });
  for (const src of ['Win32_PerfFormattedData_PerfOS_Processor',
    'Win32_PerfFormattedData_PerfProc_Process',
    'Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine',
    'Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory',
    'Win32_OperatingSystem', 'MSAcpi_ThermalZoneTemperature',
    'nvidia-smi', 'IDProcess=$gamePid']) {
    assert.ok(script.includes(src), src);
  }
  assert.doesNotMatch(script, /RunAs|Start-Process.*Verb/);
  assert.equal(Metrics.shouldCollectDetailed(true, { finishing: false }), true);
  assert.equal(Metrics.shouldCollectDetailed(false, {}), false);
  assert.equal(Metrics.shouldCollectDetailed(true, null), false);
  assert.equal(Metrics.shouldCollectDetailed(true, { finishing: true }), false);
});

test('settings: overlayDetailed desligado por padrão, liga salvando', async () => {
  const state = await call('state:get');
  assert.equal(state.settings.overlayDetailed, false);
  assert.deepEqual(state.storeHome.recommended, []);
  assert.deepEqual(state.storeHome.promotions, []);
  const saved = await call('settings:save', { overlayDetailed: true });
  assert.equal(saved.settings.overlayDetailed, true);
  const back = await call('settings:save', { overlayDetailed: false });
  assert.equal(back.settings.overlayDetailed, false);
  assert.equal(typeof exposedApi.getStoreHome, 'function');
  await exposedApi.getStoreHome();
  assert.equal(invokeCalls.at(-1)[0], 'store:home');
});

test('store:home: vitrine com promoções reais e loja nomeada', async () => {
  const state = await call('store:home', true);
  const { recommended, promotions } = state.storeHome;
  assert.ok(recommended.length > 0, 'recomendados');
  assert.ok(promotions.length > 0, 'promoções');
  for (const item of [...recommended, ...promotions]) {
    assert.ok(item.name && item.store && item.source, item.name);
    assert.ok('cover' in item && 'icon' in item && 'banner' in item);
    assert.ok(Array.isArray(item.genres));
    assert.ok(item.price === null || typeof item.price === 'number');
  }
  for (const item of promotions) {
    assert.ok(item.discountPercent > 0, item.name);
    assert.ok(item.originalPrice > item.price, item.name);
    assert.ok(['Steam', 'Epic', 'GOG'].includes(item.store));
  }
  const celeste = promotions.find(i => i.name === 'Celeste');
  assert.ok(celeste, 'Celeste em promoção');
  assert.equal(celeste.store, 'Steam');
  assert.equal(celeste.price, 14.99);
  assert.equal(celeste.discountPercent, 75);
  // Cache: segunda chamada sem force não busca de novo e mantém itens.
  const again = await call('store:home');
  assert.equal(again.storeHome.promotions.length, promotions.length);
});

test('página fora da biblioteca: preços nas 3 lojas + adquirido/caminho', async () => {
  const search = await call('catalog:search', 'Hades');
  assert.ok(search.results.some(r => r.id === 'steam:1145360'));
  const det = await call('game:details', 'store:steam:1145360');
  assert.equal(det.details.name, 'Hades');
  assert.equal(det.storePrices.length, 3);
  const byStore = Object.fromEntries(det.storePrices.map(p => [p.store, p]));
  assert.equal(byStore.Steam.price, 24.99);
  assert.equal(byStore.Epic.price, 19.99);
  assert.equal(byStore.GOG.price, 24.99);
  assert.equal(byStore.Epic.discountPercent, 50);
  assert.ok(byStore.Steam.url.includes('1145360'));
  // Marcar adquirido a partir do item plano da vitrine.
  const home = (await call('state:get')).storeHome;
  const celeste = home.promotions.find(i => i.name === 'Celeste');
  const marked = await call('game:mark-owned', celeste);
  assert.equal(marked.gameId, 'steam:504230');
  const game = marked.games.find(g => g.id === 'steam:504230');
  assert.equal(game.owned, true);
  assert.equal(game.installed, false);
  assert.equal(game.price.final, 14.99);
  // Informar caminho continua funcionando.
  const exe = path.join(userData, 'Celeste', 'Celeste.exe');
  dialogResult = { canceled: false, filePaths: [exe] };
  const withPath = await call('game:set-path', 'steam:504230');
  const installed = withPath.games.find(g => g.id === 'steam:504230');
  assert.equal(installed.installed, true);
  assert.equal(installed.exePath, exe);
  dialogResult = { canceled: true, filePaths: [] };
});

test('jogo de fora sem arquivo local: cards do schema completo', async () => {
  await call('game:mark-owned', { id: 'manual:moon', source: 'manual',
    name: 'Moon Sweepers', appid: '999001', cover: '', url: '' });
  const res = await call('game:achievements', 'manual:moon');
  assert.equal(res.achievements.length, 5);
  assert.equal(res.total, 5);
  assert.equal(res.unlocked, 0);
  assert.match(res.note, /lista completa/);
  assert.ok(res.achievements[0].iconLocked !== undefined);
  assert.equal(res.error, null);
});

test('Steam: horas da conta separadas + cards apesar do cache de resumo', async () => {
  await call('account:steam-connect');
  const state = await call('state:get');
  const hades = state.games.find(g => g.id === 'steam:1145360');
  assert.ok(hades, 'Hades da conta na biblioteca');
  assert.equal(hades.playtimeMinutes, 600);
  assert.equal(hades.storeHours, 10);
  assert.equal(hades.accountPlaytimeMinutes, 600);
  assert.equal(hades.launcherPlaytimeMinutes, 0);
  assert.equal(hades.playtimeSeconds, 0);
  // O sync gravou só o resumo (2/5, sem lista). Abrir a página tem
  // que buscar a lista completa — regressão v0.5.2 dos cards vazios.
  const res = await call('game:achievements', 'steam:1145360');
  assert.ok(statsCalls > 0, 'buscou a página de conquistas da conta');
  assert.equal(res.achievements.length, 5);
  assert.equal(res.unlocked, 2);
  assert.equal(res.total, 5);
  assert.match(res.note, /resumo/);
  assert.ok(res.achievements.every(a => a.name && 'iconLocked' in a));
  const after = await call('state:get');
  const updated = after.games.find(g => g.id === 'steam:1145360');
  assert.equal(updated.achievements.list.length, 5);
  assert.deepEqual(updated.achievementsSummary, { unlocked: 2, total: 5 });
});
