const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const A = require('../src/lib/accounts');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');
const fxj = n => JSON.parse(fx(n));

test('Steam: login na página oficial e retorno reconhecido', () => {
  // Sem OpenID/chave: a janela oficial loga e o main só reconhece (e
  // barra) o retorno p/ localhost; a sessão da Community é o que vale.
  assert.match(A.steamCommunityLoginUrl(), /steamcommunity\.com\/login/);
  assert.equal(A.STEAM_RETURN, 'http://localhost/lume-steam-auth');
});
test('Epic: URL de login, código do JSON e token', () => {
  assert.match(A.epicLoginUrl(), /epicgames\.com\/id\/login\?redirectUrl=/);
  assert.match(decodeURIComponent(A.epicLoginUrl()), /clientId=34a02cf8f4414e29b15921876da36f9a/);
  assert.equal(A.extractEpicCode('{"authorizationCode":"abc123","redirectUrl":"x"}'), 'abc123');
  assert.equal(A.extractEpicCode('https://www.epicgames.com/id/api/redirect?code=xyz9'), 'xyz9');
  const tok = A.parseEpicToken({ access_token: 'a', refresh_token: 'r', account_id: 'acc1',
    displayName: 'Erik', expires_at: new Date(Date.now() + 3600e3).toISOString() });
  assert.equal(tok.displayName, 'Erik');
  assert.ok(tok.expiresAt > Date.now());
  assert.equal(A.parseEpicToken({ error: 'x' }), null);
});
test('Epic: entitlements + catálogo viram jogos não instalados', () => {
  const ents = A.parseEpicEntitlements(fxj('epic-entitlements.json'));
  assert.equal(ents.length, 3); // asset Unreal fora; DLC entra marcado
  assert.equal(ents.find(e => e.appName === 'FortniteDLC').isDlc, true);
  const games = A.epicAccountGames(ents, A.parseEpicCatalog(fxj('epic-catalog.json')));
  assert.deepEqual(games.map(g => g.name),
    ['Fortnite', 'Genshin Impact', 'Fortnite DLC']);
  assert.equal(games[2].isDlc, true); // groupDlcs tira da grade
  assert.equal(games[0].installed, false);
  assert.equal(games[0].cover, 'https://cdn/fn-tall.jpg');
  assert.equal(games[0].hero, 'https://cdn/fn-wide.jpg');
  assert.equal(games[0].namespace, 'fn');
  assert.equal(games[1].cover, 'https://cdn/gi-thumb.jpg');
});
test('dynamicstore/userdata: appids únicos, sem filtrar ferramenta', () => {
  assert.deepEqual(A.parseDynamicStoreUserdata(fx('steam-dynamicstore-userdata.json')),
    ['730', '1245620', '228980', '1145360']);
  assert.deepEqual(A.parseDynamicStoreUserdata({ rgOwnedApps: [10, '20', 10, 'x', null] }),
    ['10', '20']);
  assert.deepEqual(A.parseDynamicStoreUserdata('<html>login</html>'), []);
  assert.deepEqual(A.parseDynamicStoreUserdata(null), []);
  assert.deepEqual(A.parseDynamicStoreUserdata('{"rgOwnedApps":[730,440]}'), ['730', '440']);
});
test('página de jogos logada: rgGames com escapes e conquistas', () => {
  const games = A.parseSteamGamesPage(fx('steam-games-page.html'));
  assert.equal(games.length, 3);
  assert.deepEqual(games[0], { appid: '730', name: 'Counter-Strike 2',
    playtimeMinutes: 12345, lastPlayedUnix: 1798000000,
    achievementsUnlocked: 12, achievementsTotal: 167 });
  assert.equal(games[1].name, 'ELDEN RING [Edição "Especial"]'); // colchete dentro da string
  assert.equal(games[1].lastPlayedUnix, 1797000000);
  assert.equal(games[1].achievementsUnlocked, null);
  assert.deepEqual(A.parseSteamGamesPage('<html>sem jogos</html>'), []);
  assert.deepEqual(A.parseSteamGamesPage('var rgGames = [quebrado'), []);
});
test('steamAccountGames: monta sem chave, ferramenta fora, sem-nome provisório', () => {
  const appids = A.parseDynamicStoreUserdata(fx('steam-dynamicstore-userdata.json'));
  const meta = {};
  for (const g of A.parseSteamGamesPage(fx('steam-games-page.html'))) meta[g.appid] = g;
  const games = A.steamAccountGames(appids, meta);
  // 228980 = ferramenta fora; 1145360 sem nome entra já com nome
  // provisório honesto (não some p/ reaparecer no próximo sync).
  assert.deepEqual(games.map(g => g.name),
    ['Buscando nome…', 'Counter-Strike 2', 'ELDEN RING [Edição "Especial"]']);
  const cs2 = games.find(g => g.appid === '730');
  assert.equal(cs2.id, 'steam:730');
  assert.equal(cs2.accountKey, 'steam:730');
  assert.equal(cs2.installed, false);
  assert.equal(cs2.launchUri, 'steam://rungameid/730');
  assert.equal(cs2.accountPlaytimeMinutes, 12345);
  assert.equal(cs2.achievementsUnlocked, 12);
  assert.match(cs2.cover, /730\/library_600x900\.jpg/);
  const provisorio = games.find(g => g.appid === '1145360');
  assert.equal(provisorio.namePending, true);
  assert.equal(provisorio.typePending, true);
  assert.equal(provisorio.accountPlaytimeMinutes, null);
  // Comportamento antigo (omitir provisório) continua disponível.
  const semProvisorio = A.steamAccountGames(appids, meta, { includeUnnamed: false });
  assert.deepEqual(semProvisorio.map(g => g.appid), ['730', '1245620']);
});
test('página de conquistas: desbloqueada, travada, datas en/pt, ícones', () => {
  const list = A.parseSteamAchievementsPage(fx('steam-achievements-page.html'));
  assert.equal(list.length, 3);
  assert.equal(list[0].name, 'Primeiro Sangue');
  assert.equal(list[0].description, 'Derrote o primeiro chefe & avance');
  assert.equal(list[0].achieved, true);
  assert.ok(list[0].unlockTime > 0);
  assert.match(list[0].icon, /abc123\.jpg$/);
  assert.equal(list[1].achieved, false);
  assert.equal(list[1].unlockTime, null);
  assert.match(list[1].iconGray, /def456_gray\.jpg$/);
  assert.match(list[1].icon, /def456\.jpg$/);
  assert.equal(list[2].achieved, true);
  assert.ok(list[2].unlockTime > list[0].unlockTime);
  assert.deepEqual(A.parseSteamAchievementsPage('<html>nada</html>'), []);
});
test('profile XML: id e persona', () => {
  assert.deepEqual(A.parseSteamProfileXml(fx('steam-profile.xml')), {
    steamId: '76561198000000001', personaName: 'Erik' });
  assert.equal(A.parseSteamProfileXml('<profile></profile>'), null);
});

// ---------- v0.4.5: conquistas Steam sem chave + DLC ----------
test('conquistas Steam: resultado com lista, resumo e erros claros', () => {
  const ok = A.parseSteamAchievementsResult(fx('steam-achievements-page.html'),
    { status: 200, finalUrl: 'https://steamcommunity.com/profiles/76561198000000001/stats/1245620/achievements/' });
  assert.equal(ok.error, '');
  assert.equal(ok.unlocked, 2);
  assert.equal(ok.total, 3);
  // Variante aspas simples + resumo pt no topo.
  const variant = A.parseSteamAchievementsResult(fx('steam-achievements-summary.html'), { status: 200 });
  assert.equal(variant.total, 2);
  assert.equal(variant.unlocked, 1);
  assert.deepEqual(A.parseSteamAchievementsSummary(fx('steam-achievements-summary.html')),
    { unlocked: 2, total: 3 });
  assert.deepEqual(A.parseSteamAchievementsSummary(
    '<div>12 of 167 achievements earned</div>'), { unlocked: 12, total: 167 });
  // Sessão da loja != Community: página de login vira erro explicado.
  const login = A.parseSteamAchievementsResult(fx('steam-achievements-login.html'),
    { status: 200, finalUrl: 'https://steamcommunity.com/login/home/' });
  assert.equal(login.errorCode, 'login-required');
  assert.match(login.error, /Community/);
  const priv = A.parseSteamAchievementsResult(fx('steam-achievements-private.html'), { status: 200 });
  assert.equal(priv.errorCode, 'private-profile');
  assert.match(priv.error, /privado/);
  assert.equal(A.parseSteamAchievementsResult('', { status: 404 }).errorCode, 'not-found');
  assert.equal(A.parseSteamAchievementsResult('<html>???</html>', { status: 200 }).errorCode,
    'parse-failed');
});
test('conquistas Steam: URLs em ordem e validade do cache', () => {
  const urls = A.steamAchievementsUrls('76561198000000001', '730');
  assert.deepEqual(urls.map(u => u.kind), ['profile', 'profile', 'my', 'my', 'defs']);
  assert.match(urls[0].url, /profiles\/76561198000000001\/stats\/730\/achievements\/$/);
  assert.deepEqual(A.steamAchievementsUrls('', 'abc'), []);
  const now = Date.now();
  assert.equal(A.achievementsCacheState(
    { at: new Date(now - 3600e3).toISOString(), list: [1] }, now).fresh, true);
  assert.equal(A.achievementsCacheState(
    { at: new Date(now - 7 * 3600e3).toISOString(), list: [1] }, now).fresh, false);
  assert.equal(A.achievementsCacheState(
    { at: new Date(now - 20 * 60e3).toISOString(), error: 'x' }, now).fresh, false);
});
test('Steam conta: DLC confirmado marcado, jogo parecido mantido', () => {
  const meta = {
    4162040: { name: 'Zenless Zone Zero', type: 'game' },
    4162100: { name: 'Zenless Zone Zero - Pacote de Teste', type: 'dlc',
      isDlc: true, parentAppid: '4162040', parentName: 'Zenless Zone Zero' },
    999001: { name: 'Zenless Zone Zero II', type: 'game' },
  };
  const games = A.steamAccountGames(['4162040', '4162100', '999001'], meta);
  assert.equal(games.length, 3); // agrupar fora da grade é do groupDlcs
  assert.equal(games.find(g => g.appid === '4162100').isDlc, true);
  assert.equal(games.find(g => g.appid === '4162100').parentAppid, '4162040');
  assert.equal(games.find(g => g.appid === '999001').isDlc, false);
  assert.ok(games[0].iconCandidates.length > 0);
});

// ---------- v0.4.8: sync idempotente, Epic paginado, planejador Steam ----------
test('Steam sync repetido não duplica, não cresce e remoção some', () => {
  const fxSync = fxj('steam-sync.json');
  // 1º sync: nomes parciais — provisórios entram já, ferramenta fora,
  // appid repetido na lista não duplica.
  const sync1 = A.steamAccountGames(fxSync.appids, fxSync.metaParcial);
  assert.deepEqual(sync1.map(g => g.accountKey).sort(),
    ['steam:1145360', 'steam:1245620', 'steam:730', 'steam:999001']);
  assert.equal(sync1.find(g => g.appid === '1145360').name, 'Buscando nome…');
  assert.equal(sync1.find(g => g.appid === '1145360').namePending, true);
  const first = A.replaceAccountGames([], sync1);
  assert.equal(first.total, 4);
  // Repetir o MESMO sync: conjunto idêntico, nada adicionado/removido.
  const again = A.replaceAccountGames(first.games,
    A.steamAccountGames(fxSync.appids, fxSync.metaParcial));
  assert.deepEqual(again.games, first.games);
  assert.deepEqual(again.added, []);
  assert.deepEqual(again.removed, []);
  // Nomes/tipos completam: mesmos ids, só o rótulo muda (sem duplicar).
  const sync2 = A.steamAccountGames(fxSync.appids, fxSync.metaCompleto);
  const completed = A.replaceAccountGames(again.games, sync2);
  assert.equal(completed.total, 4);
  assert.deepEqual(completed.added, []);
  assert.deepEqual(completed.removed, []);
  assert.ok(completed.changed.includes('steam:1145360'));
  assert.equal(completed.games.find(g => g.appid === '1145360').name, 'Hades');
  assert.equal(completed.games.find(g => g.appid === '999001').isDlc, true);
  const completedAgain = A.replaceAccountGames(completed.games,
    A.steamAccountGames(fxSync.appids, fxSync.metaCompleto));
  assert.deepEqual(completedAgain.games, completed.games);
  // Jogo que saiu da conta some do conjunto.
  const sync3 = A.steamAccountGames(fxSync.appidsSemElden, fxSync.metaCompleto);
  const shrunk = A.replaceAccountGames(completed.games, sync3);
  assert.equal(shrunk.total, 3);
  assert.deepEqual(shrunk.removed, ['steam:1245620']);
  assert.ok(!shrunk.games.some(g => g.appid === '1245620'));
});
test('planSteamMetadata: lotes até completar, failedAt não trava a fila', () => {
  const fxSync = fxj('steam-sync.json');
  const now = 1800000000000;
  const plan = A.planSteamMetadata(fxSync.appids, fxSync.metaParcial,
    { now, batchSize: 2, concurrency: 6 });
  assert.equal(plan.total, 4); // ferramenta fora da conta
  assert.equal(plan.complete, 1); // só o CS2 tem nome+tipo
  assert.equal(plan.done, false);
  // Sem nome primeiro, depois quem só falta o tipo; lotes cobrem tudo
  // (sem teto de 80 exigindo sync manual repetido).
  assert.deepEqual(plan.batches, [['999001', '1145360'], ['1245620']]);
  assert.equal(plan.concurrency, 6);
  // Quem falhou há pouco é adiado e NÃO consome vaga de lote.
  const metaFalha = { ...fxSync.metaParcial,
    1145360: { failedAt: now - 1000 },
    999001: { failedAt: now - 1000, notFound: true } };
  const plan2 = A.planSteamMetadata(fxSync.appids, metaFalha, { now, batchSize: 2 });
  assert.deepEqual(plan2.batches, [['1245620']]);
  assert.deepEqual(plan2.deferred.map(d => d.appid), ['1145360', '999001']);
  assert.ok(plan2.deferred[1].retryAt > plan2.deferred[0].retryAt); // notFound espera mais
  assert.equal(plan2.nextRetryAt, plan2.deferred[0].retryAt);
  // Depois do prazo, volta para a fila; completo = done.
  const plan3 = A.planSteamMetadata(fxSync.appids, metaFalha,
    { now: now + 31 * 24 * 3600 * 1000, batchSize: 10 });
  assert.equal(plan3.deferred.length, 0);
  assert.equal(A.planSteamMetadata(fxSync.appids, fxSync.metaCompleto, { now }).done, true);
  // appdetails: sucesso, success:false (notFound) e lixo (transitório).
  const okMeta = A.steamMetaFromAppDetails('1145360', { 1145360: { success: true,
    data: { name: 'Hades', type: 'game', steam_appid: 1145360,
      header_image: 'https://cdn/h.jpg' } } }, now);
  assert.equal(okMeta.name, 'Hades');
  assert.equal(okMeta.headerImage, 'https://cdn/h.jpg');
  assert.equal(okMeta.notFound, false);
  const gone = A.steamMetaFromAppDetails('999001',
    { 999001: { success: false } }, now);
  assert.deepEqual([gone.notFound, gone.failedAt], [true, now]);
  const lixo = A.steamMetaFromAppDetails('999001', null, now);
  assert.deepEqual([lixo.notFound, lixo.failedAt], [false, now]);
});
test('Epic paginador: 3 páginas com repetição/borda, nada perdido', () => {
  const fixture = fxj('epic-entitlements-pages.json');
  const pager = A.createEpicEntitlementsPager({ pageSize: fixture.pageSize });
  const starts = [];
  let req, pageIdx = 0;
  while ((req = pager.nextRequest())) {
    starts.push(req.start);
    // Envelope com total, como a API pode devolver.
    pager.acceptPage({ entitlements: fixture.pages[pageIdx++], total: fixture.total });
  }
  assert.deepEqual(starts, [0, 4, 8]); // anda pelo rawCount, para no total
  const ents = pager.entitlements();
  // Asset ue, consumível, revogado e Mac fora; repetido uma vez só;
  // sem catalogItemId/namespace entra incompleto em vez de sumir.
  assert.deepEqual(ents.map(e => e.accountKey).sort(), [
    'epic:app:semcatalogo', 'epic:catalog:cat999', 'epic:d524c:def456',
    'epic:fn:abc123', 'epic:fn:dlc789', 'epic:ns1:addon1', 'epic:ns1:hades1',
  ]);
  assert.equal(ents.find(e => e.catalogItemId === 'dlc789').isDlc, true);
  assert.equal(ents.find(e => e.catalogItemId === 'addon1').isDlc, true);
  assert.equal(ents.find(e => e.appName === 'SemCatalogo').incomplete, true);
  const stats = pager.stats();
  assert.deepEqual([stats.pages, stats.fetchedRaw, stats.unique, stats.done,
    stats.stalled, stats.truncated], [3, 12, 7, true, false, false]);
  // Jogos da conta a partir disso: DLC/addon marcados, provisório ok.
  const games = A.epicAccountGames(ents, A.parseEpicCatalog(fxj('epic-catalog.json')));
  assert.equal(games.length, 7);
  assert.equal(games.find(g => g.appid === 'Fortnite').accountKey, 'epic:fn:abc123');
  assert.equal(games.find(g => g.appid === 'SemCatalogo').name, 'Sem Catalogo');
  // Sync repetido idempotente; remoção some.
  const first = A.replaceAccountGames([], games);
  const again = A.replaceAccountGames(first.games,
    A.epicAccountGames(ents, A.parseEpicCatalog(fxj('epic-catalog.json'))));
  assert.deepEqual(again.games, first.games);
  assert.deepEqual(again.added, []);
  const shrunk = A.replaceAccountGames(first.games,
    games.filter(g => g.appid !== 'Hades'));
  assert.deepEqual(shrunk.removed, ['epic:ns1:hades1']);
});
test('Epic paginador: teto do servidor, envelope, start ignorado, vazio', () => {
  const mk = n => ({ namespace: 'ns', catalogItemId: `c${n}`,
    appName: `Jogo${n}`, entitlementType: 'EXECUTABLE' });
  // Servidor limita a página a 2 mesmo pedindo 5000, sem total: o
  // paginador sonda até a página vazia em vez de parar na primeira.
  const pager = A.createEpicEntitlementsPager({ pageSize: 5000 });
  const pages = [[mk(1), mk(2)], [mk(3), mk(4)], [mk(5)], []];
  const starts = [];
  let req, i = 0;
  while ((req = pager.nextRequest())) {
    starts.push(req.start);
    pager.acceptPage(pages[i++]);
  }
  assert.deepEqual(starts, [0, 2, 4, 5]);
  assert.equal(pager.entitlements().length, 5);
  assert.equal(pager.stats().stalled, false);
  // Servidor ignorando start (mesma página sempre): para e avisa.
  const stuck = A.createEpicEntitlementsPager({ pageSize: 2 });
  stuck.acceptPage([mk(1), mk(2)]);
  const res = stuck.acceptPage([mk(1), mk(2)]);
  assert.equal(res.done, true);
  assert.equal(stuck.stats().stalled, true);
  assert.equal(stuck.nextRequest(), null);
  // Conta vazia de verdade: uma página vazia encerra.
  const empty = A.createEpicEntitlementsPager({ pageSize: 100 });
  empty.acceptPage([]);
  assert.equal(empty.done, true);
  assert.deepEqual(empty.entitlements(), []);
  // Resposta malformada não vira loop nem biblioteca vazia silenciosa.
  const bad = A.createEpicEntitlementsPager({ pageSize: 100 });
  bad.acceptPage('<html>login</html>');
  assert.equal(bad.stats().malformedPages, 1);
  assert.equal(bad.done, true);
  assert.match(A.epicEntitlementsUrl('acc 1', { start: 4, count: 100 }),
    /account\/acc%201\/entitlements\?start=4&count=100$/);
});
test('Epic catálogo: lotes, outra plataforma fora, appName estável', () => {
  const ents = A.parseEpicEntitlements([
    { namespace: 'a', catalogItemId: 'win1', appName: 'JogoWin', entitlementType: 'EXECUTABLE' },
    { namespace: 'b', catalogItemId: 'mac1', appName: 'JogoMac', entitlementType: 'EXECUTABLE' },
    { namespace: 'c', catalogItemId: 'semcat', appName: 'JogoSemCat', entitlementName: 'Jogo Sem Cat', entitlementType: 'EXECUTABLE' },
  ]);
  const plan = A.planEpicCatalog(ents, { win1: { name: 'Jogo Win' },
    morto: { missing: true } }, { batchSize: 1 });
  assert.deepEqual(plan.missingIds, ['mac1', 'semcat']);
  assert.deepEqual(plan.batches, [['mac1'], ['semcat']]);
  assert.match(A.epicCatalogBulkUrl(['a b', 'c']), /id=a%20b&id=c&country=BR/);
  const catalog = A.parseEpicCatalog({
    // appId do catálogo diverge do entitlement: id continua o do
    // entitlement (o do manifesto instalado), sem duplicar no sync.
    win1: { title: 'Jogo Win', namespace: 'a', categories: [{ path: 'games' }],
      releaseInfo: [{ appId: 'JogoWinMac', platform: ['Mac'] },
        { appId: 'OutroNome', platform: ['Windows'] }] },
    mac1: { title: 'Jogo Mac', namespace: 'b', categories: [{ path: 'games' }],
      releaseInfo: [{ appId: 'JogoMac', platform: ['Mac'] }] },
  });
  assert.equal(catalog.win1.windows, true);
  assert.equal(catalog.win1.appName, 'OutroNome'); // release Windows, não a Mac
  assert.equal(catalog.mac1.windows, false);
  const games = A.epicAccountGames(ents, catalog);
  assert.deepEqual(games.map(g => g.id), ['epic:JogoSemCat', 'epic:JogoWin']);
  assert.equal(games.find(g => g.appid === 'JogoWin').name, 'Jogo Win');
  // Mesmo appName por dois namespaces/edições: um jogo só.
  const dup = A.epicAccountGames(A.parseEpicEntitlements([
    { namespace: 'a', catalogItemId: 'x1', appName: 'MesmoJogo', entitlementType: 'EXECUTABLE' },
    { namespace: 'b', catalogItemId: 'x2', appName: 'mesmojogo', entitlementType: 'EXECUTABLE' },
  ]), {});
  assert.equal(dup.length, 1);
  // Sem appName nem nome: provisório honesto com id estável, não some.
  const prov = A.epicAccountGames([{ namespace: 'z', catalogItemId: 'z9',
    appName: '', entitlementName: '', entitlementType: 'EXECUTABLE',
    isDlc: false, accountKey: 'epic:z:z9' }], {});
  assert.equal(prov[0].id, 'epic:z:z9');
  assert.equal(prov[0].namePending, true);
});
test('Epic token: refresh sem refresh_token não apaga a sessão salva', () => {
  const now = 1800000000000;
  const saved = A.parseEpicToken({ access_token: 'a1', refresh_token: 'r1',
    account_id: 'acc1', displayName: 'Erik',
    expires_at: new Date(now + 3600e3).toISOString(),
    refresh_expires_at: new Date(now + 30 * 24 * 3600e3).toISOString() }, now);
  assert.equal(A.epicTokenState(saved, now).valid, true);
  assert.equal(A.epicTokenState(saved, now + 3600e3).needsRefresh, true);
  assert.equal(A.epicTokenState(null, now).reason, 'sem-token');
  assert.equal(A.epicTokenState({ accessToken: 'x' }, now).needsRefresh, false);
  // Resposta de refresh enxuta (sem refresh_token/displayName).
  const fresh = A.parseEpicToken({ access_token: 'a2', account_id: 'acc1',
    expires_in: 3600 }, now + 3600e3);
  const merged = A.mergeEpicToken(saved, fresh);
  assert.equal(merged.accessToken, 'a2');
  assert.equal(merged.refreshToken, 'r1'); // herdado, não apagado
  assert.equal(merged.displayName, 'Erik');
  assert.ok(merged.refreshExpiresAt > now);
  // Conta diferente não mistura; token inválido não substitui.
  assert.equal(A.mergeEpicToken(saved,
    { accessToken: 'x', accountId: 'outra' }), null);
  assert.equal(A.mergeEpicToken(saved, null), null);
});
test('classificação de erro Epic/Steam: sessão x rede x HTTP em pt-BR', () => {
  const expired = A.classifyEpicError({ status: 401,
    json: { errorCode: 'errors.com.epicgames.account.oauth.invalid_token' } });
  assert.deepEqual([expired.code, expired.needsReconnect, expired.retryable],
    ['session-expired', true, false]);
  assert.match(expired.message, /sessão da Epic expirou/);
  const grant = A.classifyEpicError({ status: 400, phase: 'token',
    json: { errorCode: 'errors.com.epicgames.account.oauth.invalid_grant' } });
  assert.equal(grant.code, 'session-expired');
  const net = A.classifyEpicError({ error: new Error('fetch failed') });
  assert.deepEqual([net.code, net.needsReconnect], ['network', false]);
  assert.match(net.message, /Sem conexão com a Epic/);
  assert.equal(A.classifyEpicError({ status: 429 }).code, 'rate-limited');
  assert.equal(A.classifyEpicError({ status: 503 }).code, 'server');
  assert.equal(A.classifyEpicError({ status: 404 }).code, 'http');
  assert.equal(A.classifyEpicError({ status: 404 }).needsReconnect, false);
  assert.equal(A.classifySteamError({ loginRequired: true }).code, 'session-expired');
  assert.equal(A.classifySteamError({}).code, 'network');
  assert.equal(A.classifySteamError({ status: 500 }).code, 'server');
});
test('dedupeAccountGames: provisório e definitivo do mesmo jogo fundem', () => {
  const games = A.dedupeAccountGames([
    { id: 'epic:z:z9', accountKey: 'epic:z:z9', source: 'epic', appid: '',
      name: 'Jogo da Epic (nome pendente)', namePending: true,
      namespace: 'z', catalogItemId: 'z9' },
    { id: 'epic:JogoZ', accountKey: 'epic:z:z9', source: 'epic',
      appid: 'JogoZ', name: 'Jogo Z', namespace: 'z', catalogItemId: 'z9',
      cover: 'https://cdn/z.jpg' },
    { id: 'steam:730', source: 'steam', appid: '730', name: 'Counter-Strike 2' },
    { id: 'steam:730', source: 'steam', appid: 730, name: 'Counter-Strike 2' },
  ]);
  assert.equal(games.length, 2);
  assert.equal(games[0].name, 'Jogo Z'); // nome real vence o provisório
  assert.equal(games[0].cover, 'https://cdn/z.jpg');
  assert.equal(A.accountGameKey({ source: 'epic', appid: 'Fortnite',
    namespace: 'fn', catalogItemId: 'abc123' }), 'epic:fn:abc123');
  assert.equal(A.accountGameKey({ id: 'epic:Fortnite', source: 'epic' }),
    'epic:app:fortnite');
});

// ---------- v0.5.3: horas das lojas em campos claros ----------
test('horas Steam: vêm do rgGames; ausente = null, zero informado = 0', () => {
  const semHoras = A.parseSteamGamesPage(
    'var rgGames = [{"appid":10,"name":"Sem Horas"},'
    + '{"appid":20,"name":"Zero Horas","playtime_forever":0}];');
  assert.equal(semHoras[0].playtimeMinutes, null); // não inventa 0
  assert.equal(semHoras[1].playtimeMinutes, 0);
  const games = A.steamAccountGames(['730', '10'], {
    730: { name: 'Counter-Strike 2', playtimeMinutes: 12345 },
    10: { name: 'Sem Horas', playtimeMinutes: null },
  });
  const cs2 = games.find(g => g.appid === '730');
  assert.equal(cs2.accountPlaytimeMinutes, 12345);
  assert.equal(cs2.playtimeMinutes, 12345);
  assert.equal(cs2.storeHours, 205.8);
  assert.equal(cs2.storePlaytimeSource, 'steam');
  const sem = games.find(g => g.appid === '10');
  assert.equal(sem.playtimeMinutes, null);
  assert.equal(sem.storeHours, null);
  assert.equal(sem.storePlaytimeSource, null);
  assert.deepEqual(A.storePlaytimeFields(-5, 'steam'),
    { accountPlaytimeMinutes: null, playtimeMinutes: null,
      storeHours: null, storePlaytimeSource: null });
});
test('horas Epic: entitlement não traz; library-service preenche ou null', () => {
  const ents = A.parseEpicEntitlements(fxj('epic-entitlements.json'));
  const games = A.epicAccountGames(ents, A.parseEpicCatalog(fxj('epic-catalog.json')));
  assert.ok(games.every(g => g.accountPlaytimeMinutes === null
    && g.storeHours === null && g.storePlaytimeSource === null));
  assert.match(A.epicPlaytimeUrl('conta1'), /playtime\/account\/conta1\/all$/);
  // totalTime em segundos -> minutos; sem tempo/sem id ficam fora.
  assert.deepEqual(A.parseEpicPlaytime(fxj('epic-playtime.json')),
    { fortnite: 6000, genshinimpact: 90 });
  const withHours = A.applyEpicPlaytime(
    [{ name: 'Fortnite', appid: 'Fortnite' }, { name: 'Outro', appid: 'Outro' }],
    fxj('epic-playtime.json'));
  assert.equal(withHours[0].accountPlaytimeMinutes, 6000);
  assert.equal(withHours[0].storeHours, 100);
  assert.equal(withHours[0].storePlaytimeSource, 'epic');
  assert.equal(withHours[1].accountPlaytimeMinutes, undefined); // intacto
  assert.deepEqual(A.parseEpicPlaytime(null), {});
});
test('horas herdadas no sync mantêm campos claros sincronizados', () => {
  const prev = A.steamAccountGames(['730'],
    { 730: { name: 'Counter-Strike 2', playtimeMinutes: 600 } });
  const next = A.steamAccountGames(['730'],
    { 730: { name: 'Counter-Strike 2', playtimeMinutes: null } });
  const { games } = A.replaceAccountGames(prev, next);
  assert.equal(games[0].accountPlaytimeMinutes, 600);
  assert.equal(games[0].playtimeMinutes, 600);
  assert.equal(games[0].storeHours, 10);
  assert.equal(games[0].storePlaytimeSource, 'steam');
});
