const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const A = require('../src/lib/accounts');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');
const fxj = n => JSON.parse(fx(n));

test('loginusers.vdf: SteamID, persona e mais recente', () => {
  const users = A.parseLoginUsers(fx('loginusers.vdf'));
  assert.equal(users.length, 2);
  const main = users.find(u => u.mostRecent);
  assert.equal(main.steamId, '76561198000000001');
  assert.equal(main.personaName, 'Erik');
  assert.deepEqual(A.parseLoginUsers('lixo'), []);
});
test('OpenID: URL de login e retorno com claimed_id', () => {
  assert.match(A.steamOpenIdUrl(), /steamcommunity\.com\/openid\/login/);
  const ret = A.parseOpenIdReturn(
    'http://localhost/lume-steam-auth?openid.mode=id_res&openid.claimed_id='
    + encodeURIComponent('https://steamcommunity.com/openid/id/76561198000000001'));
  assert.equal(ret.steamId, '76561198000000001');
  assert.equal(A.parseOpenIdReturn('http://localhost/outro?openid.claimed_id=x'), null);
});
test('GetOwnedGames: jogos da conta, horas e ferramenta fora', () => {
  const games = A.parseOwnedGames(fxj('owned-games.json'));
  assert.deepEqual(games.map(g => g.name), ['Counter-Strike 2', 'ELDEN RING']);
  assert.equal(games[0].installed, false);
  assert.equal(games[0].accountPlaytimeMinutes, 12345);
  assert.match(games[1].cover, /1245620\/library_600x900\.jpg/);
  assert.deepEqual(A.parseOwnedGames({ response: {} }), []);
});
test('Epic: URL de login, código do JSON e token', () => {
  assert.match(A.epicLoginUrl(), /epicgames\.com\/id\/login\?redirectUrl=/);
  assert.match(decodeURIComponent(A.epicLoginUrl()), /clientId=34a02cf8f4414e29b15921876da36f9a/);
  assert.equal(A.extractEpicCode('{"authorizationCode":"abc123","redirectUrl":"x"}'), 'abc123');
  assert.equal(A.extractEpicCode('https://www.epicgames.com/id/api/redirect?code=xyz9'), 'xyz9');
  const tok = A.parseEpicToken({ access_token: 'a', refresh_token: 'r', account_id: 'acc1',
    displayName: 'Erik', expires_at: '2027-01-01T00:00:00.000Z' });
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
test('steamAccountGames: monta sem chave, filtra ferramenta e sem-nome', () => {
  const appids = A.parseDynamicStoreUserdata(fx('steam-dynamicstore-userdata.json'));
  const meta = {};
  for (const g of A.parseSteamGamesPage(fx('steam-games-page.html'))) meta[g.appid] = g;
  const games = A.steamAccountGames(appids, meta);
  // 228980 = ferramenta fora; 1145360 sem nome conhecido = omitido por padrão.
  assert.deepEqual(games.map(g => g.name), ['Counter-Strike 2', 'ELDEN RING [Edição "Especial"]']);
  assert.equal(games[0].id, 'steam:730');
  assert.equal(games[0].installed, false);
  assert.equal(games[0].launchUri, 'steam://rungameid/730');
  assert.equal(games[0].accountPlaytimeMinutes, 12345);
  assert.equal(games[0].achievementsUnlocked, 12);
  assert.match(games[0].cover, /730\/library_600x900\.jpg/);
  const comSemNome = A.steamAccountGames(appids,
    { ...meta, 1145360: { includeUnnamed: true } });
  assert.equal(comSemNome.find(g => g.appid === '1145360').name, 'Jogo 1145360');
  assert.equal(comSemNome.find(g => g.appid === '1145360').accountPlaytimeMinutes, null);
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
test('profile XML: id, persona e avatar', () => {
  assert.deepEqual(A.parseSteamProfileXml(fx('steam-profile.xml')), {
    steamId: '76561198000000001', personaName: 'Erik',
    avatar: 'https://avatars.steamstatic.com/abc_full.jpg' });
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
