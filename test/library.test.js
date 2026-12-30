const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseAppManifest, parseEpicManifest, epicManifestDirs, scanEpic } = require('../src/lib/games');
const { availableSources, recentGames, visibleGames } = require('../src/lib/library');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');

test('Epic sem DisplayName: usa AppName e outro drive', () => {
  const g = parseEpicManifest(fx('epic-sem-displayname.item'));
  assert.equal(g.name, 'Genshin Impact');
  assert.match(g.executable, /^D:\\Epic Games\\GenshinImpact\\GenshinImpact\.exe$/);
  assert.match(g.launchUri, /^com\.epicgames\.launcher:\/\/apps\/genshin%3Adeadbeefcafe%3AGenshinImpact/);
});
test('Epic bIsIncomplete com pasta+exe: jogo instalado entra', () => {
  const g = parseEpicManifest(fx('epic-incompleto-instalado.item'));
  assert.equal(g.name, 'Rocket League');
  assert.equal(g.sizeBytes, 24000000000);
});
test('Epic incompleto sem exe: download não terminou, fica fora', () => {
  assert.equal(parseEpicManifest(fx('epic-incompleto-sem-exe.item')), null);
});
test('Epic: pastas de manifests do ambiente e do registro', () => {
  const dirs = epicManifestDirs(
    { ProgramData: 'D:\\ProgramData', ALLUSERSPROFILE: 'C:\\ProgramData' },
    { appDataPath: 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data' });
  assert.ok(dirs.some(d => d === 'D:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests'));
  assert.ok(dirs.some(d => d === 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests'));
  assert.equal(new Set(dirs.map(d => d.toLowerCase())).size, dirs.length);
});
test('Epic: scan lê .item em subpasta e deduplica', () => {
  const files = {
    'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests': [
      { name: 'a.item', isDirectory: () => false },
      { name: 'sub', isDirectory: () => true },
    ],
    'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests\\sub': [
      { name: 'b.item', isDirectory: () => false },
    ],
  };
  const fakeFs = {
    readdirSync: dir => files[dir] || (() => { throw new Error('ENOENT'); })(),
    readFileSync: p => (p.endsWith('a.item') ? fx('epic.item') : fx('epic-sem-displayname.item')),
  };
  const games = scanEpic({ ProgramData: 'C:\\ProgramData' }, {}, fakeFs);
  assert.deepEqual(games.map(g => g.name).sort(), ['Fortnite', 'Genshin Impact']);
});
test('Steam: Steamworks Common Redistributables não é jogo', () => {
  assert.equal(parseAppManifest(fx('appmanifest_228980.acf'), 'C:\\Steam'), null);
});
test('Steam: nome appid_304050 vira pasta e marca needsName', () => {
  const g = parseAppManifest(fx('appmanifest_304050.acf'), 'C:\\Steam');
  assert.equal(g.name, 'Trove');
  assert.equal(g.needsName, true);
  assert.match(g.capsule, /304050\/capsule_616x353\.jpg/);
});

const G = [
  { id: 'steam:1', source: 'steam', name: 'Alpha', favorite: true, lastSession: { startedAt: '2026-12-29T10:00:00Z' } },
  { id: 'steam:2', source: 'steam', name: 'Beta', favorite: false, lastPlayedUnix: 1798588800 },
  { id: 'manual:x', source: 'manual', name: 'Gama', favorite: false },
];
test('abas: fontes disponíveis só com jogo da loja', () => {
  assert.deepEqual(availableSources(G), ['steam', 'manual']); // sem Epic, sem filtro Epic
  assert.deepEqual(availableSources([]), []);
});
test('recentes: só jogados, mais recente primeiro', () => {
  const r = recentGames(G);
  assert.equal(r.fallback, false);
  assert.deepEqual(r.games.map(g => g.name), ['Beta', 'Alpha']);
});
test('recentes sem sessões: fallback com a biblioteca e aviso', () => {
  const fresh = G.map(g => ({ ...g, lastSession: null, lastPlayedUnix: null }));
  const r = visibleGames(fresh, { tab: 'recent' });
  assert.equal(r.recentFallback, true);
  assert.equal(r.games.length, 3);
});
test('biblioteca: todos, filtro por fonte e busca', () => {
  assert.equal(visibleGames(G, { tab: 'library' }).games.length, 3);
  assert.deepEqual(visibleGames(G, { tab: 'library', source: 'manual' }).games.map(g => g.name), ['Gama']);
  assert.deepEqual(visibleGames(G, { tab: 'library', query: 'alp' }).games.map(g => g.name), ['Alpha']);
  assert.deepEqual(visibleGames(G, { tab: 'favorite' }).games.map(g => g.name), ['Alpha']);
});

// ---------- v0.4.5: DLC fora da grade ----------
test('DLC confirmado some da grade e vai p/ detalhes do base', () => {
  const { groupDlcs, isConfirmedDlc, visibleGames: vg } =
    require('../src/lib/library');
  const games = [
    { id: 'steam:4162040', source: 'steam', appid: '4162040', name: 'Zenless Zone Zero', type: 'game' },
    { id: 'steam:4162100', source: 'steam', appid: '4162100', name: 'Zenless Zone Zero - Pacote',
      type: 'dlc', isDlc: true, parentAppid: '4162040' },
    { id: 'steam:999001', source: 'steam', appid: '999001', name: 'Zenless Zone Zero II', type: 'game' },
    { id: 'steam:888', source: 'steam', appid: '888', name: 'Expansão Standalone' },
    { id: 'epic:dlc1', source: 'epic', appid: 'FortniteDLC', name: 'Fortnite DLC',
      isDlc: true, parentCatalogItemId: 'abc123' },
    { id: 'epic:fn', source: 'epic', appid: 'Fortnite', name: 'Fortnite', catalogItemId: 'abc123' },
  ];
  const grouped = groupDlcs(games);
  assert.deepEqual(grouped.games.map(g => g.name),
    ['Zenless Zone Zero', 'Zenless Zone Zero II', 'Expansão Standalone', 'Fortnite']);
  assert.equal(grouped.games[0].dlcs[0].name, 'Zenless Zone Zero - Pacote');
  assert.equal(grouped.games[3].dlcs[0].name, 'Fortnite DLC');
  assert.equal(grouped.dlcs.length, 0);
  // Nome parecido sem confirmação de tipo NÃO esconde jogo de verdade.
  assert.equal(isConfirmedDlc(games[2]), false);
  assert.equal(isConfirmedDlc(games[3]), false);
  assert.equal(isConfirmedDlc({ name: 'Jogo - DLC Edition' }), false);
  // Grade (visibleGames) também não mostra DLC, mesmo sem groupDlcs antes.
  const visible = vg(games, { tab: 'library' }).games.map(g => g.name);
  assert.ok(!visible.includes('Zenless Zone Zero - Pacote'));
  assert.ok(visible.includes('Zenless Zone Zero II'));
  // DLC órfão sai da grade e volta separado.
  const orphan = groupDlcs([games[1]]);
  assert.equal(orphan.games.length, 0);
  assert.equal(orphan.dlcs.length, 1);
});
