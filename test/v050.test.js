const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { createChildRegistry } = require('../src/lib/children');
const { SETTINGS_DEFAULTS, normalizeSettings } = require('../src/lib/library');
const { shouldAutoShowOverlay, canOpenOverlay, decideF9Toggle,
  createF9ToggleGate } = require('../src/lib/f9watcher');
const A = require('../src/lib/accounts');
const G = require('../src/lib/games');
const C = require('../src/lib/catalog');

// ---------- fechamento mata os ajudantes (item 1) ----------
function fakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.kill = () => { child.killed = true; return true; };
  return child;
}
test('fechamento: killAll mata a árvore de cada ajudante vivo', () => {
  const calls = [];
  const reg = createChildRegistry({ isWin: true,
    execFileSync: (file, args) => calls.push([file, args]) });
  const f9 = reg.track(fakeChild(111));
  const pm = reg.track(fakeChild(222));
  assert.equal(reg.size, 2);
  reg.killAll();
  assert.equal(f9.killed, true);
  assert.equal(pm.killed, true);
  // taskkill /T /F síncrono: filho do PowerShell não fica segurando arquivo.
  assert.deepEqual(calls, [
    ['taskkill', ['/pid', '111', '/T', '/F']],
    ['taskkill', ['/pid', '222', '/T', '/F']],
  ]);
  assert.equal(reg.size, 0);
});
test('fechamento: ajudante que já saiu não é morto de novo', () => {
  const calls = [];
  const reg = createChildRegistry({ isWin: true,
    execFileSync: (file, args) => calls.push([file, args]) });
  const done = reg.track(fakeChild(333));
  done.emit('exit', 0);
  assert.equal(reg.size, 0);
  const dead = reg.track(fakeChild(444));
  dead.exitCode = 0; // morreu sem emitir (corrida)
  reg.killAll();
  assert.equal(dead.killed, false);
  assert.deepEqual(calls, []);
  // Fora do Windows: só kill(), sem taskkill.
  const reg2 = createChildRegistry({ isWin: false });
  const c = reg2.track(fakeChild(555));
  reg2.killAll();
  assert.equal(c.killed, true);
});

// ---------- settings (item 10) ----------
test('settings: padrões minimize ligado, tray e startup desligados', () => {
  assert.deepEqual(SETTINGS_DEFAULTS,
    { minimizeOnLaunch: true, closeToTray: false, openAtLogin: false });
  assert.deepEqual(normalizeSettings(null), SETTINGS_DEFAULTS);
  assert.deepEqual(normalizeSettings({}), SETTINGS_DEFAULTS);
  // Minimizar só desliga com false explícito (disco antigo sem a chave).
  assert.equal(normalizeSettings({ closeToTray: true }).minimizeOnLaunch, true);
  assert.deepEqual(
    normalizeSettings({ minimizeOnLaunch: false, closeToTray: true, openAtLogin: true }),
    { minimizeOnLaunch: false, closeToTray: true, openAtLogin: true });
});
test('settings: salvar só aceita booleanos das chaves conhecidas', () => {
  const base = normalizeSettings(null);
  const next = normalizeSettings(
    { closeToTray: true, openAtLogin: 'sim', minimizeOnLaunch: 0, lixo: true }, base);
  assert.deepEqual(next,
    { minimizeOnLaunch: true, closeToTray: true, openAtLogin: false });
  assert.deepEqual(normalizeSettings(null, next), next); // nada muda sem entrada
});

// ---------- overlay abre uma vez por sessão (itens 5/6) ----------
test('overlay: abre sozinho uma vez; fechar no F9 não reabre no poll', () => {
  const session = { gameId: 'steam:730', state: 'running', overlayShownOnce: false };
  assert.equal(shouldAutoShowOverlay(session, false), false); // sem confirmar
  assert.equal(shouldAutoShowOverlay(session, true), true); // confirmou: abre
  session.overlayShownOnce = true; // main marca ao abrir
  // Usuário fechou no F9: polls seguintes não reabrem.
  assert.equal(shouldAutoShowOverlay(session, true), false);
  // Sessão encerrada/sem sessão: nunca abre.
  assert.equal(shouldAutoShowOverlay({ ...session, overlayShownOnce: false,
    state: 'ended' }, true), false);
  assert.equal(shouldAutoShowOverlay(null, true), false);
});
test('overlay: F9 sem sessão não alterna nem consome o gate', () => {
  const gate = createF9ToggleGate();
  assert.equal(canOpenOverlay(null), false);
  assert.deepEqual(decideF9Toggle({ session: null, source: 'watcher', now: 1000, gate }),
    { toggle: false, reason: 'no-session' });
  // Primeiro aperto de verdade (sessão aguardando processo) funciona.
  const waiting = { gameId: 'scan:x', state: 'waiting' };
  assert.equal(canOpenOverlay(waiting), true);
  assert.equal(decideF9Toggle({ session: waiting, source: 'watcher', now: 1100, gate }).toggle,
    true);
});

// ---------- nome provisório (item 2) ----------
test('provisório: nunca número cru, sempre Buscando nome… + namePending', () => {
  assert.equal(A.steamProvisionalName('1145360'), 'Buscando nome…');
  for (const meta of [{}, { '1145360': { name: '1145360', type: 'game' } },
    { '1145360': { name: 'Jogo Steam 1145360', type: 'game' } }]) {
    const [g] = A.steamAccountGames(['1145360'], meta);
    assert.equal(g.name, 'Buscando nome…');
    assert.equal(g.namePending, true);
  }
  assert.equal(G.isUselessSteamName('1145360', '1145360'), true);
  assert.equal(G.isUselessSteamName('Jogo Steam 1145360', '1145360'), true);
  assert.equal(G.isUselessSteamName('Hades', '1145360'), false);
});
test('provisório legado salvo não vira nome real no sync seguinte', () => {
  const prev = [{ id: 'steam:1145360', accountKey: 'steam:1145360',
    source: 'steam', appid: '1145360', name: 'Jogo Steam 1145360', installed: false }];
  // Sync ainda sem nome: continua provisório (não herda o legado).
  const pending = A.replaceAccountGames(prev, A.steamAccountGames(['1145360'], {})).games[0];
  assert.equal(pending.name, 'Buscando nome…');
  assert.equal(pending.namePending, true);
  // Nome real chega: substitui o provisório.
  const real = A.replaceAccountGames(prev,
    A.steamAccountGames(['1145360'], { '1145360': { name: 'Hades', type: 'game' } })).games[0];
  assert.equal(real.name, 'Hades');
  assert.equal(real.namePending, false);
  // Nome real salvo não regride p/ provisório num sync sem metadados.
  const kept = A.replaceAccountGames([real], A.steamAccountGames(['1145360'], {})).games[0];
  assert.equal(kept.name, 'Hades');
  assert.equal(kept.namePending, false);
});

// ---------- Epic: paginação parcial e token expirado (item 4) ----------
const epicPage = (ids, total) => ({ entitlements: ids.map(id => ({
  namespace: 'ns', catalogItemId: id, appName: `App${id}`,
  entitlementName: `Jogo ${id}` })), total });
test('Epic: paginação parcial é incompleta e não substitui a salva', () => {
  // Servidor repete a mesma página (start ignorado): stalled.
  const pager = A.createEpicEntitlementsPager({ pageSize: 2 });
  pager.acceptPage(epicPage(['a', 'b'], 10));
  pager.acceptPage(epicPage(['a', 'b'], 10));
  const stats = pager.stats();
  assert.equal(stats.stalled, true);
  assert.equal(A.epicPaginationIncomplete(stats), true);
  // Teto de páginas: truncated também é incompleto.
  const pager2 = A.createEpicEntitlementsPager({ pageSize: 1, maxPages: 1 });
  pager2.acceptPage(epicPage(['a'], 10));
  assert.equal(pager2.nextRequest(), null);
  assert.equal(A.epicPaginationIncomplete(pager2.stats()), true);
  // Página ilegível conta como incompleta; sync completo, não.
  const pager3 = A.createEpicEntitlementsPager({ pageSize: 2 });
  pager3.acceptPage({ lixo: true });
  assert.equal(A.epicPaginationIncomplete(pager3.stats()), true);
  const pager4 = A.createEpicEntitlementsPager({ pageSize: 2 });
  pager4.acceptPage(epicPage(['a', 'b'], 2));
  assert.equal(A.epicPaginationIncomplete(pager4.stats()), false);
  assert.equal(pager4.entitlements().length, 2);
});
test('Epic: token expirado pede reconectar, sem apagar a biblioteca', () => {
  for (const input of [{ status: 401 },
    { status: 400, phase: 'token', json: { errorCode: 'invalid_grant' } },
    { json: { error: 'invalid_token' } }]) {
    const r = A.classifyEpicError(input);
    assert.equal(r.needsReconnect, true, JSON.stringify(input));
    assert.match(r.message, /Conectar Epic/);
    assert.match(r.message, /biblioteca salva foi mantida/);
  }
  // Rede/429 não derrubam a conexão.
  assert.equal(A.classifyEpicError({ status: 429 }).needsReconnect, false);
  assert.equal(A.classifyEpicError({}).needsReconnect, false);
});

// ---------- catálogo adiado p/ v0.5.1: preço só da fonte (item 11) ----------
test('catálogo: sem preço na fonte, price null e sem promoção', () => {
  const [steam] = C.parseSteamSearch({ items: [
    { id: 1145360, name: 'Hades', type: 'app' }] });
  assert.equal(steam.price, null);
  assert.equal(steam.onSale, false);
  assert.deepEqual(C.parseSteamPrices({ 1145360: { success: true, data: {} } }), {});
  const [epic] = C.parseEpicSearch({ data: { Catalog: { searchStore: {
    elements: [{ id: 'x', namespace: 'ns', title: 'Hades' }] } } } });
  assert.equal(epic.price, null);
  assert.equal(epic.onSale, false);
  const [gog] = C.parseGogSearch({ products: [{ id: 1, slug: 'hades', title: 'Hades' }] });
  assert.equal(gog.price, null);
  assert.equal(C.parseGogPrice({ price: {} }), null);
});
test('catálogo: desconto só do preço que a fonte traz', () => {
  const [steam] = C.parseSteamSearch({ items: [{ id: 1145360, name: 'Hades',
    type: 'app', price: { currency: 'BRL', final: 2499, initial: 4999 } }] });
  assert.equal(steam.price.final, 24.99);
  assert.equal(steam.price.discountPercent, 50);
  assert.equal(steam.onSale, true);
  const prices = C.parseSteamPrices({ 1145360: { success: true, data: {
    price_overview: { currency: 'BRL', final: 2499, initial: 4999,
      discount_percent: 50, final_formatted: 'R$ 24,99' } } } });
  assert.equal(prices['1145360'].discountPercent, 50);
  // Sem desconto na fonte: 0%, nunca inventado.
  const [full] = C.parseSteamSearch({ items: [{ id: 730, name: 'CS2',
    type: 'app', price: { currency: 'BRL', final: 0, initial: 0 } }] });
  assert.equal(full.price.discountPercent, 0);
  assert.equal(full.onSale, false);
  const gog = C.parseGogPrice({ price: { final: 'R$ 24,99', base: 'R$ 49,99',
    discount: '-50%' } });
  assert.equal(gog.final, 24.99);
  assert.equal(gog.discountPercent, 50);
});
