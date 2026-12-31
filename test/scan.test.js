const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const S = require('../src/lib/scan');
const G = require('../src/lib/games');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');

test('registro não é mais fonte: parse ok, candidatos sempre vazios', () => {
  const entries = S.parseRegUninstall(fx('registry-uninstall.txt'));
  assert.equal(entries.length, 5);
  // Nem o Hades em C:\\Games entra pelo registro: pasta de jogos entra
  // pela varredura de pastas, não pelo registro (aleatórios da v0.4.3).
  assert.deepEqual(S.registryCandidates(entries), []);
  assert.deepEqual(S.registryCandidates([]), []);
  assert.deepEqual(S.registryCandidates(null), []);
});
test('pickExe ignora ajudantes e prefere o exe do jogo', () => {
  const exe = S.pickExe([
    { name: 'UnityCrashHandler64.exe', size: 1000000 },
    { name: 'unins000.exe', size: 500000 },
    { name: 'Hades.exe', size: 80000000 },
    { name: 'HadesLauncher.exe', size: 2000000 },
  ], 'Hades');
  assert.equal(exe.name, 'Hades.exe');
  assert.equal(S.pickExe([{ name: 'setup.exe', size: 1 }], 'X'), null);
});
test('storesearch: só match com confiança', () => {
  const items = [
    { id: 1145360, name: 'Hades', type: 'app' },
    { id: 999, name: 'Hades II', type: 'app' },
  ];
  assert.equal(S.pickSteamSearchMatch('Hades', items).appid, '1145360');
  assert.equal(S.pickSteamSearchMatch('Jogo Inventado XYZ', items), null);
  assert.equal(S.pickSteamSearchMatch('Hades', [{ id: 1, name: 'Hades', type: 'dlc' }]), null);
});
test('dedupe: loja vence scan/manual, removido não volta', () => {
  const steam = [{ id: 'steam:730', source: 'steam', name: 'Counter-Strike 2',
    installLocation: 'D:\\Steam\\cs2' }];
  const scan = [
    { id: 'scan:a', source: 'scan', name: 'Counter-Strike 2', installLocation: 'D:\\Steam\\cs2' },
    { id: 'scan:b', source: 'scan', name: 'Hades', installLocation: 'C:\\Games\\Hades' },
    { id: 'scan:c', source: 'scan', name: 'Celeste', installLocation: 'C:\\Games\\Celeste' },
  ];
  const removed = [S.removedKey(scan[2])];
  const out = S.dedupeGames([steam, scan], removed);
  assert.deepEqual(out.map(g => g.id), ['steam:730', 'scan:b']);
});
test('normalizeName tira edição e pontuação', () => {
  assert.equal(S.normalizeName('The Witcher 3: Wild Hunt — GOTY Edition'),
    'the witcher 3 wild hunt');
  assert.equal(S.normalizeName('Hades™'), 'hades');
});
test('isGameDirPath: pasta de jogos é sinal forte, raiz não', () => {
  assert.equal(S.isGameDirPath('C:\\Games\\Hades'), true);
  assert.equal(S.isGameDirPath('D:\\Jogos\\Celeste'), true);
  assert.equal(S.isGameDirPath('E:\\Epic Games\\Fortnite'), true);
  assert.equal(S.isGameDirPath('C:\\XboxGames\\Forza'), true);
  assert.equal(S.isGameDirPath('C:\\Games'), false);
  assert.equal(S.isGameDirPath('C:\\Program Files\\Hades'), false);
  assert.equal(S.isGameDirPath('D:\\SteamLibrary\\steamapps\\common\\CS2'), false);
});
test('registro: nenhum sinal (tamanho/exe/pasta) traz jogo de volta', () => {
  const GB_KB = 100 * 1024 * 1024;
  const entries = [
    { displayName: 'CapCut', installLocation: 'C:\\Program Files\\CapCut',
      displayIcon: 'C:\\Program Files\\CapCut\\CapCut.exe', estimatedSizeKB: GB_KB,
      publisher: 'ByteDance' },
    { displayName: "Baldur's Gate 3", installLocation: 'D:\\BG3',
      displayIcon: 'D:\\BG3\\bin\\bg3.exe', estimatedSizeKB: GB_KB,
      publisher: 'Larian Studios' },
    { displayName: 'Jogo de Fora', installLocation: 'C:\\Games\\Jogo de Fora',
      displayIcon: 'C:\\Games\\Jogo de Fora\\Jogo de Fora.exe',
      estimatedSizeKB: GB_KB },
    { displayName: 'Programa Aleatório', installLocation: 'C:\\Program Files\\Aleatorio',
      displayIcon: 'C:\\Program Files\\Aleatorio\\Aleatorio.exe',
      estimatedSizeKB: GB_KB, publisher: 'Alguém' },
  ];
  assert.deepEqual(S.registryCandidates(entries), []);
});
test('pastas de jogos conhecidas: raízes e candidata de subpasta', () => {
  const roots = S.knownGameFolderRoots({ USERPROFILE: 'C:\\Users\\Erik' });
  for (const r of ['C:\\Games', 'D:\\Jogos', 'E:\\Game', 'F:\\Games',
    'C:\\Users\\Erik\\Games', 'C:\\Users\\Erik\\Jogos']) {
    assert.ok(roots.includes(r), r);
  }
  assert.ok(!roots.some(r => /Program Files|Desktop|Downloads/i.test(r)));
  const cand = S.gameFolderCandidate('D:\\Games', 'Hades');
  assert.equal(cand.name, 'Hades');
  assert.equal(cand.installLocation, 'D:\\Games\\Hades');
  assert.equal(cand.confidence, 'high');
  // Fora de pasta de jogos / pasta ruim / removido: não entra.
  assert.equal(S.gameFolderCandidate('C:\\Program Files', 'Hades'), null);
  assert.equal(S.gameFolderCandidate('C:\\Desktop', 'Hades'), null);
  assert.equal(S.gameFolderCandidate('D:\\Games', 'CapCut'), null);
  assert.equal(S.gameFolderCandidate('D:\\Games', 'Cache'), null);
  const removed = [S.removedKey({ source: 'scan', name: 'Hades',
    installLocation: 'D:\\Games\\Hades' })];
  assert.equal(S.gameFolderCandidate('D:\\Games', 'Hades', removed), null);
});
test('rescan substitui: aleatório antigo some, pasta de jogos fica', () => {
  const roots = S.knownGameFolderRoots({ USERPROFILE: 'C:\\Users\\Erik' });
  const previous = [
    { id: 'scan:1', source: 'scan', name: 'Programa Aleatório',
      installLocation: 'C:\\Program Files\\Aleatorio',
      executable: 'C:\\Program Files\\Aleatorio\\Aleatorio.exe' },
    { id: 'scan:2', source: 'scan', name: 'Desktop Coisa',
      installLocation: 'C:\\Users\\Erik\\Desktop\\Coisa',
      executable: 'C:\\Users\\Erik\\Desktop\\Coisa\\Coisa.exe' },
    { id: 'scan:d:\\games\\hades\\hades.exe', source: 'scan', name: 'Hades',
      installLocation: 'D:\\Games\\Hades', executable: 'D:\\Games\\Hades\\Hades.exe',
      appid: '1145360', cover: 'https://cdn/hades.jpg' },
  ];
  const next = [
    { id: 'scan:d:\\games\\hades\\hades.exe', source: 'scan', name: 'Hades',
      installLocation: 'D:\\Games\\Hades', executable: 'D:\\Games\\Hades\\Hades.exe' },
    { id: 'scan:3', source: 'scan', name: 'Celeste',
      installLocation: 'C:\\Users\\Erik\\Games\\Celeste',
      executable: 'C:\\Users\\Erik\\Games\\Celeste\\Celeste.exe' },
    // Mesmo no resultado novo, fora de pasta conhecida não entra.
    { id: 'scan:4', source: 'scan', name: 'FotoPro',
      installLocation: 'C:\\Program Files\\FotoPro',
      executable: 'C:\\Program Files\\FotoPro\\FotoPro.exe' },
    // Ajudante/redistribuível dentro da pasta de jogos: fora.
    { id: 'scan:5', source: 'scan', name: 'Redist',
      installLocation: 'D:\\Games\\Redist',
      executable: 'D:\\Games\\Redist\\vcredist_x64.exe' },
  ];
  const removed = [S.removedKey(next[1])];
  const out = S.replaceScanGames(previous, next, { roots, removed });
  assert.deepEqual(out.map(g => g.name), ['Hades']);
  // Arte/appid do mesmo jogo são herdados; o resto do antigo, não.
  assert.equal(out[0].appid, '1145360');
  assert.equal(out[0].cover, 'https://cdn/hades.jpg');
  // Rescan vazio limpa tudo (nada de acumular resultado velho).
  assert.deepEqual(S.replaceScanGames(previous, [], { roots }), []);
});
test('NOT_GAME não mata jogo com nome parecido', () => {
  for (const g of ['SteamWorld Dig', "Assassin's Creed Unity",
    "Assassin's Creed Origins", 'Driver San Francisco', 'Wallpaper Engine',
    'Microsoft Flight Simulator', 'Arc Raiders', 'Mirror\'s Edge']) {
    assert.equal(S.NOT_GAME.test(g), false, g);
  }
  for (const app of ['CapCut', 'Canva', 'Figma', 'OBS Studio', 'Streamlabs',
    'Voicemod', 'NordVPN', 'qBittorrent', 'PCSX2', 'Ryujinx', 'Playnite',
    'Heroic Games Launcher', 'Amazon Games', 'Google Chrome', 'Slack']) {
    assert.equal(S.NOT_GAME.test(app), true, app);
  }
});
test('pickExe: ajudante novo fora, exe pequeno sem nome fora, homônimo fica', () => {
  const exe = S.pickExe([
    { name: 'crashpad_handler.exe', size: 2000000 },
    { name: 'GameWebHelper.exe', size: 5000000 },
    { name: 'HadesTray.exe', size: 1000000 },
    { name: 'EasyAntiCheat.exe', size: 3000000 },
    { name: 'Hades.exe', size: 80000000 },
  ], 'Hades');
  assert.equal(exe.name, 'Hades.exe');
  // Só exe pequeno que não casa com o nome: não é o jogo.
  assert.equal(S.pickExe([{ name: 'start.exe', size: 100000 }], 'Hades'), null);
  // Exe pequeno mas homônimo (indie): fica.
  assert.equal(S.pickExe([{ name: 'Celeste.exe', size: 200000 }], 'Celeste').name,
    'Celeste.exe');
  // Jogo chamado Agent: exe homônimo não é ajudante.
  assert.equal(S.pickExe([{ name: 'Agent.exe', size: 50000000 }], 'Agent').name,
    'Agent.exe');
});
test('isBadFolder: pastas de sistema/utilitário fora, jogo dentro', () => {
  for (const f of ['Program Files', 'AppData', 'CapCut', 'PCSX2', 'Cache',
    'Saved Games', 'System32', 'Epic Games']) {
    assert.equal(S.isBadFolder(f), true, f);
  }
  for (const f of ['Hades', 'Games', 'Jogos', 'ELDEN RING']) {
    assert.equal(S.isBadFolder(f), false, f);
  }
});

test('storesearch ZZZ: match por nome e por sigla, com tiny_image', () => {
  const items = JSON.parse(fx('storesearch-zzz.json')).items;
  const byName = S.pickSteamSearchMatch('Zenless Zone Zero', items);
  assert.equal(byName.appid, '4162040');
  assert.match(byName.tinyImage, /4162040\/[0-9a-f]+\/capsule_231x87\.jpg/);
  // "zzz" (como o Erik chama) casa pelas iniciais, não pelo pacote/DLC.
  assert.equal(S.pickSteamSearchMatch('ZZZ', items).appid, '4162040');
  assert.equal(S.pickSteamSearchMatch('Jogo Inventado XYZ', items), null);
});
test('cadeia de capa 2:3 ordenada, com hash da loja na frente', () => {
  const items = JSON.parse(fx('storesearch-zzz.json')).items;
  const match = S.pickSteamSearchMatch('Zenless Zone Zero', items);
  const art = G.steamArtFromSearchMatch(match);
  assert.equal(art.appid, '4162040');
  const files = [...new Set(art.coverCandidates
    .map(u => u.split(/[?#]/)[0].split('/').pop()))];
  assert.deepEqual(files, ['library_600x900_2x.jpg', 'library_600x900.jpg',
    'capsule_616x353.jpg', 'capsule_231x87.jpg', 'header.jpg',
    'library_hero.jpg', 'logo.png', 'icon.jpg']);
  // Primeira candidata: capa 2:3 na pasta com hash que a loja devolveu.
  assert.match(art.coverCandidates[0],
    /store_item_assets\/steam\/apps\/4162040\/[0-9a-f]+\/library_600x900_2x\.jpg$/);
  // A tiny_image exata está na cadeia (posição do capsule_231x87).
  assert.ok(art.coverCandidates.includes(match.tinyImage));
  // Sem duplicatas e sem URL vazia: placeholder é o último recurso.
  assert.equal(new Set(art.coverCandidates).size, art.coverCandidates.length);
  assert.ok(art.coverCandidates.every(u => /^https:\/\//.test(u)));
});
test('cadeia de hero/banner ordenada e campos legados compatíveis', () => {
  const c = G.steamArtCandidates('4162040');
  const heroFiles = [...new Set(c.hero.map(u => u.split('/').pop()))];
  assert.deepEqual(heroFiles.slice(0, 4), ['library_hero.jpg',
    'capsule_616x353.jpg', 'header.jpg', 'capsule_231x87.jpg']);
  // Caminho novo (store_item_assets) antes do legado, por arquivo.
  assert.match(c.cover[0], /shared\.cloudflare\.steamstatic\.com\/store_item_assets\/steam\/apps\/4162040\/library_600x900_2x\.jpg$/);
  assert.match(c.cover[1], /cdn\.cloudflare\.steamstatic\.com\/steam\/apps\/4162040\/library_600x900_2x\.jpg$/);
  const urls = G.steamCoverUrls('730');
  assert.equal(urls.cover,
    'https://cdn.cloudflare.steamstatic.com/steam/apps/730/library_600x900.jpg');
  assert.ok(urls.coverCandidates.length > 8);
  assert.deepEqual(G.steamArtCandidates('').cover, []);
  assert.deepEqual(G.steamArtCandidates('abc').hero, []);
});
test('artCache guarda appid achado + tiny_image e reconstrói a cadeia', () => {
  const items = JSON.parse(fx('storesearch-zzz.json')).items;
  const match = S.pickSteamSearchMatch('ZZZ', items);
  const entry = G.artCacheEntry(match, 123);
  assert.equal(entry.appid, '4162040');
  assert.equal(entry.tinyImage, match.tinyImage);
  assert.equal(entry.complete, true); // tiny_image com hash = arte completa
  assert.equal(entry.at, 123);
  const art = G.steamArtFromCache(entry);
  assert.equal(art.appid, '4162040');
  assert.match(art.coverCandidates[0], /\/[0-9a-f]+\/library_600x900_2x\.jpg$/);
  assert.equal(G.artCacheEntry(null), null);
  assert.equal(G.steamArtFromCache({ missAt: 1 }), null);
});

// ---------- v0.4.5: Hydra fora das pastas conhecidas, cache de arte, ícone ----------
function fakeFsFromTree(tree) {
  const norm = p => String(p).replace(/\\+$/, '').toLowerCase();
  const index = new Map();
  const walk = (node, prefix) => {
    index.set(norm(prefix), node);
    for (const [name, child] of Object.entries(node)) {
      const full = prefix.endsWith('\\') ? prefix + name : `${prefix}\\${name}`;
      if (child && typeof child === 'object' && !child.$symlink) walk(child, full);
      else index.set(norm(full), child);
    }
  };
  for (const [root, node] of Object.entries(tree)) walk(node, root);
  return {
    readdirSync(dir) {
      const node = index.get(norm(dir));
      if (!node || typeof node !== 'object') throw new Error('ENOENT');
      return Object.entries(node).map(([name, child]) => ({
        name,
        isDirectory: () => Boolean(child && typeof child === 'object' && !child.$symlink),
        isFile: () => !(child && typeof child === 'object'),
        isSymbolicLink: () => Boolean(child && child.$symlink),
      }));
    },
    statSync(p) {
      const node = index.get(norm(p));
      if (node === undefined) throw new Error('ENOENT');
      return { size: typeof node === 'number' ? node : 0,
        isDirectory: () => Boolean(node && typeof node === 'object') };
    },
    readFileSync(p) {
      const node = index.get(norm(p));
      if (node === undefined || typeof node === 'object') throw new Error('ENOENT');
      return '';
    },
    existsSync: p => index.has(norm(p)),
  };
}
test('varredura ampla: Hydra no C:, Downloads\\Hydra, raiz e perfil; sistema fora', () => {
  const tree = JSON.parse(fx('hydra-tree.json'));
  const fake = fakeFsFromTree(tree);
  const found = S.scanDriveRoots({
    env: { USERPROFILE: 'C:\\Users\\Erik' }, drives: ['C', 'D'], fsImpl: fake,
  });
  const names = found.map(g => g.name);
  // Moon Sweepers (pasta MoonSweepers dentro de C:\Hydra) é O caso do Erik.
  assert.ok(names.includes('Moon Sweepers'), names.join(', '));
  const moon = found.find(g => g.name === 'Moon Sweepers');
  assert.equal(moon.installLocation, 'C:\\Hydra\\MoonSweepers');
  assert.match(moon.executable, /MoonSweepers\.exe$/);
  assert.ok(moon.signals.includes('exe-casa-com-nome'));
  assert.ok(names.includes('Stardew Valley')); // C:\Downloads\Hydra\...
  assert.ok(names.includes('Hades')); // C:\Games\...
  assert.ok(names.includes('Celeste')); // C:\MeusJogos\... (pasta qualquer)
  assert.ok(names.includes('Vampire Survivors')); // jogo na raiz do disco
  assert.ok(names.includes('Terraria')); // %USERPROFILE%\Games
  assert.ok(names.includes('ELDEN RING')); // D:\Jogos, exe em Game\
  // Sistema/utilitário/loja não poluem:
  for (const bad of ['CapCut', 'FotoPro', 'Counter-Strike Global Offensive',
    'Jogo Escondido', 'Jogo Apagado', 'Hydra', 'System32']) {
    assert.ok(!names.includes(bad), `${bad} não devia entrar: ${names.join(', ')}`);
  }
});
test('varredura ampla: remoção lembrada vale e rescan aceita sinal forte', () => {
  const tree = JSON.parse(fx('hydra-tree.json'));
  const fake = fakeFsFromTree(tree);
  const env = { USERPROFILE: 'C:\\Users\\Erik' };
  const first = S.scanDriveRoots({ env, drives: ['C'], fsImpl: fake });
  const moon = first.find(g => g.name === 'Moon Sweepers');
  const removed = [S.removedKey(moon)];
  const second = S.scanDriveRoots({ env, drives: ['C'], fsImpl: fake, removed });
  assert.ok(!second.some(g => g.name === 'Moon Sweepers'));
  // replaceScanGames: candidato Hydra (fora de pasta conhecida) com
  // sinais fica; aleatório sem sinais em Program Files continua fora.
  const roots = S.knownGameFolderRoots(env);
  const out = S.replaceScanGames([], [...first,
    { id: 'scan:x', source: 'scan', name: 'FotoPro',
      installLocation: 'C:\\Program Files\\FotoPro',
      executable: 'C:\\Program Files\\FotoPro\\FotoPro.exe' },
  ], { roots, env });
  assert.ok(out.some(g => g.name === 'Moon Sweepers'));
  assert.ok(!out.some(g => g.name === 'FotoPro'));
});
test('nome limpo e match sem espaços: MoonSweepers casa Moon Sweepers', () => {
  assert.equal(S.cleanGameFolderName('MoonSweepers'), 'Moon Sweepers');
  assert.equal(S.cleanGameFolderName('Stardew.Valley.v1.6-FitGirl'), 'Stardew Valley');
  assert.equal(S.cleanGameFolderName('Hades [CODEX]'), 'Hades');
  const items = [{ id: 1234560, name: 'Moon Sweepers', type: 'app',
    tiny_image: 'https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/1234560/0123456789abcdef0123456789abcdef01234567/capsule_231x87.jpg' }];
  assert.equal(S.pickSteamSearchMatch('MoonSweepers', items).appid, '1234560');
  assert.equal(S.pickSteamSearchMatch('moonsweepers', items).appid, '1234560');
  assert.ok(S.searchNameVariants('MoonSweepers').includes('Moon Sweepers'));
});
test('cache de arte: falha e acerto sem hash são invalidados p/ retry', () => {
  const now = 1000000000000;
  // Miss antigo (bloqueava 7 dias na v0.4.4): retry imediato.
  assert.equal(G.artCacheState({ missAt: now - 1000 }, now).shouldRetry, true);
  // Acerto só com appid, sem URL com hash (ZZZ preso no placeholder): retry.
  const incomplete = { appid: '4162040', name: 'Zenless Zone Zero', at: now - 1000 };
  assert.equal(G.artCacheState(incomplete, now).status, 'incomplete');
  assert.equal(G.steamArtNeedsRetry(incomplete, now), true);
  // Acerto completo com hash: vale.
  const items = JSON.parse(fx('storesearch-zzz.json')).items;
  const complete = G.artCacheEntry(S.pickSteamSearchMatch('ZZZ', items), now);
  assert.equal(G.artCacheState(complete, now).shouldRetry, false);
  // Invalidação em lote: miss some, incompleto fica marcado, completo fica.
  const { cache, invalidated } = G.invalidateFailedArtCache({
    'zenless zone zero': incomplete, hades: complete, celeste: { missAt: now },
  }, now);
  assert.ok(!('celeste' in cache));
  assert.equal(cache['zenless zone zero'].retryArt, true);
  assert.equal(cache['zenless zone zero'].appid, '4162040'); // reserva p/ conquistas
  assert.equal(cache.hades, complete);
  assert.deepEqual(invalidated.sort(), ['celeste', 'zenless zone zero']);
  // Teto por sessão.
  const tracker = G.createArtRetryTracker(2);
  assert.ok(tracker.shouldAttempt('zzz'));
  tracker.recordAttempt('zzz'); tracker.recordAttempt('zzz');
  assert.equal(tracker.shouldAttempt('zzz'), false);
  assert.ok(tracker.shouldAttempt('hades'));
});
test('capa 2:3 e ícone quadrado são cadeias diferentes (ZZZ)', () => {
  const items = JSON.parse(fx('storesearch-zzz.json')).items;
  const art = G.steamArtFromSearchMatch(S.pickSteamSearchMatch('Zenless Zone Zero', items));
  assert.match(art.coverCandidates[0], /library_600x900_2x\.jpg$/);
  assert.match(art.iconCandidates[0], /\/icon\.jpg$/);
  assert.match(art.icon, /\/icon\.jpg$/);
  assert.ok(art.iconCandidates.includes(items[0].tiny_image));
  // appdetails traz header/capsule com hash próprios: entram no cache.
  const details = G.parseSteamAppDetails(
    JSON.parse(fx('steam-appdetails-zzz-dlc.json')), '4162040');
  assert.equal(details.isDlc, false);
  assert.deepEqual(details.dlcAppids, ['4162100']);
  const entry = G.mergeArtCacheEntry(
    { appid: '4162040', at: 1 }, G.artCacheEntry({ ...details, appid: '4162040' }, 2));
  assert.match(entry.headerImage, /header\.jpg/);
  assert.match(entry.capsuleImage, /capsule_616x353\.jpg/);
  const art2 = G.steamArtFromCache(entry);
  assert.ok(art2.headerCandidates.some(u => /\/a{40}\/header\.jpg/.test(u)));
  assert.ok(art2.coverCandidates.some(u => /\/b{40}\/capsule_616x353\.jpg/.test(u)));
});
test('dedupe: loja vence scan do mesmo appid/nome sem espaços', () => {
  const steam = [{ id: 'steam:1234560', source: 'steam', appid: '1234560', name: 'Moon Sweepers' }];
  const scan = [{ id: 'scan:a', source: 'scan', appid: '1234560', name: 'MoonSweepers',
    installLocation: 'C:\\Hydra\\MoonSweepers' }];
  assert.deepEqual(S.dedupeGames([steam, scan]).map(g => g.id), ['steam:1234560']);
});

// ---------- v0.4.6: Hydra pela config, pasta inteira, scan profundo ----------
test('extractHydraDownloadPaths: JSON, LevelDB legível, sem vazar auth', () => {
  assert.deepEqual(S.extractHydraDownloadPaths(fx('hydra-config.json')),
    ['D:\\HydraDownloads', 'E:\\Jogos do Hydra']);
  assert.deepEqual(S.extractHydraDownloadPaths(fx('hydra-leveldb-preferences.log.txt')),
    ['D:\\Biblioteca\\Hydra Games', 'F:\\Repacks\\Hydra']);
  assert.ok(!JSON.stringify(S.extractHydraDownloadPaths(fx('hydra-config.json')))
    .includes('NAO_VAZAR'));
  // Relativo, arquivo e chave parecida não viram pasta candidata.
  assert.deepEqual(S.extractHydraDownloadPaths(
    '{"downloadPath":"pasta\\\\relativa","recentDownloadPath":"C:\\\\Downloads\\\\x.exe"}'), []);
  assert.deepEqual(S.extractHydraDownloadPaths(
    '{"downloadsPaths":["D:\\\\A","E:\\\\B"]}'), ['D:\\A', 'E:\\B']);
  assert.deepEqual(S.extractHydraDownloadPaths('lixo'), []);
});
test('hydraCandidateFolders: config do AppData primeiro, padrões depois', () => {
  const tree = JSON.parse(fx('hydra-downloads-tree.json'));
  const fake = fakeFsFromTree(tree);
  fake.readFileSync = p => {
    if (/hydralauncher\\config\.json$/i.test(p)) return fx('hydra-config.json');
    throw new Error('ENOENT');
  };
  const env = { APPDATA: 'C:\\Users\\Erik\\AppData\\Roaming',
    USERPROFILE: 'C:\\Users\\Erik' };
  const folders = S.hydraCandidateFolders(env, fake, { drives: ['C', 'D'] });
  assert.equal(folders[0], 'D:\\HydraDownloads'); // da config do Hydra
  assert.ok(folders.includes('E:\\Jogos do Hydra'));
  assert.ok(folders.includes('C:\\Users\\Erik\\Downloads\\Hydra'));
  assert.ok(folders.includes('D:\\Hydra'));
  // env como string (home) também funciona, sem config.
  const byHome = S.hydraCandidateFolders('C:\\Users\\Erik', fake, { drives: [] });
  assert.ok(byHome.includes('C:\\Users\\Erik\\Downloads\\Hydra'));
});
test('pasta do Hydra inteira: relaxado entra, instalador/redist/ajudante fora', () => {
  const tree = JSON.parse(fx('hydra-downloads-tree.json'));
  const fake = fakeFsFromTree(tree);
  const env = { USERPROFILE: 'C:\\Users\\Erik' };
  const found = S.scanHydraFolders({ env, fsImpl: fake,
    folders: ['D:\\HydraDownloads'] });
  const names = found.map(g => g.name);
  // Exe pequeno/genérico e aninhado entram (sinais relaxados).
  for (const ok of ['Moon Sweepers', 'Jogo Indie Pequeno', 'Jogo Aninhado',
    'Jogo Unreal']) {
    assert.ok(names.includes(ok), `${ok} devia entrar: ${names.join(', ')}`);
  }
  for (const bad of ['Instalador Legal', 'Redist', 'So Ajudante', 'CapCut',
    'Baixando Ainda', 'RPG']) {
    assert.ok(!names.includes(bad), `${bad} não devia entrar: ${names.join(', ')}`);
  }
  assert.ok(found.every(g => g.signals.includes('hydra-downloads')));
  assert.ok(found.every(g => g.confidence === 'high'));
  // Remoção lembrada continua valendo na pasta do Hydra.
  const moon = found.find(g => g.name === 'Moon Sweepers');
  const again = S.scanHydraFolders({ env, fsImpl: fake,
    folders: ['D:\\HydraDownloads'], removed: [S.removedKey(moon)] });
  assert.ok(!again.some(g => g.name === 'Moon Sweepers'));
});
test('scanDriveRoots v0.4.6: config do Hydra + 4 níveis, utilitário fora', () => {
  const tree = JSON.parse(fx('hydra-downloads-tree.json'));
  const fake = fakeFsFromTree(tree);
  fake.readFileSync = p => {
    if (/hydralauncher\\config\.json$/i.test(p)) return fx('hydra-config.json');
    throw new Error('ENOENT');
  };
  const env = { APPDATA: 'C:\\Users\\Erik\\AppData\\Roaming',
    USERPROFILE: 'C:\\Users\\Erik' };
  const found = S.scanDriveRoots({ env, drives: ['C', 'D'], fsImpl: fake });
  const names = found.map(g => g.name);
  // Da pasta que a config do Hydra aponta (D:\HydraDownloads).
  assert.ok(names.includes('Jogo Indie Pequeno'), names.join(', '));
  assert.ok(names.includes('Moon Sweepers'), names.join(', '));
  // Downloads\Hydra do perfil (padrão) entra relaxado...
  assert.ok(names.includes('Jogo Do Perfil'), names.join(', '));
  // ...mas jogo solto em Downloads do perfil continua fora.
  assert.ok(!names.includes('Jogo Solto Downloads'), names.join(', '));
  // 4 níveis: C:\Biblioteca\Repacks\2024\Jogo Profundo.
  const deep = found.find(g => g.name === 'Jogo Profundo');
  assert.ok(deep, names.join(', '));
  assert.equal(deep.installLocation, 'C:\\Biblioteca\\Repacks\\2024\\Jogo Profundo');
  // Utilitário enterrado fundo não ressuscita.
  assert.ok(!names.includes('FotoPro2'), names.join(', '));
  // Rescan aceita candidato Hydra dentro de Downloads do perfil.
  const out = S.replaceScanGames([], found,
    { roots: S.knownGameFolderRoots(env), env });
  assert.ok(out.some(g => g.name === 'Jogo Do Perfil'));
  assert.ok(out.some(g => g.name === 'Jogo Indie Pequeno'));
});

// ---------- v0.4.7: ferramenta fora, corroboração, biblioteca Hydra ----------
test('isNotGameName: ferramenta cai (hífen/underscore/CamelCase), jogo fica', () => {
  for (const tool of ['audio-studio-mcp', 'audio-studio-mcp.exe',
    'audio_studio_mcp', 'AudioStudioMcp', 'audio studio', 'video studio',
    'code studio', 'dev studio', 'music studio', 'photo studio',
    'streaming studio', 'recording studio', 'mixing studio',
    'mastering studio', 'FL Studio', 'Ableton Live', 'Voicemeeter Banana',
    'dev tools', 'Developer Tools', 'minha-cli', 'cli', 'mcp',
    'Dedicated Server', 'Game Server', 'server', 'bot', 'code editor',
    'text editor', 'audio editor', 'video editor', 'photo editor',
    'image editor', 'yt-dlp', 'ImageMagick', 'PowerShell']) {
    assert.equal(S.isNotGameName(tool), true, tool);
  }
  for (const game of ['Moon Sweepers', 'MoonSweepers', 'Cult of the Lamb',
    'House Flipper', 'Wallpaper Engine', 'SteamWorld Dig',
    'Steam World Dig', 'Driver: San Francisco', "Assassin's Creed Unity",
    'Game Dev Tycoon', 'Botanicula', 'Observer', 'Serverless',
    'Hades', 'Celeste']) {
    assert.equal(S.isNotGameName(game), false, game);
  }
  assert.equal(S.isBadFolder('audio-studio-mcp'), true);
  assert.equal(S.isBadFolder('SteamWorld Dig'), false);
});
test('relaxado exige corroboração: exe solto fora, indie/Unity/Unreal dentro', () => {
  const f = (name, size, rel) => ({ name, size, rel: rel || name });
  // Ferramenta com porte de jogo continua fora, relaxado ou 1º nível.
  for (const opts of [{ relaxed: true, hydraFolder: true }, {}]) {
    const tool = S.scoreGameFolder({ folderName: 'audio-studio-mcp',
      files: [f('audio-studio-mcp.exe', 50000000), f('dados.pak', 90000000)],
      dirs: [], parentName: 'Hydra', ...opts });
    assert.equal(tool.isGame, false, JSON.stringify(opts));
  }
  // Exe solto pequeno sem dados: fora nem na pasta do Hydra.
  assert.equal(S.scoreGameFolder({ folderName: 'Jogo Solto',
    files: [f('solto.exe', 100000)], dirs: [], parentName: 'Hydra',
    relaxed: true, hydraFolder: true }).isGame, false);
  // Exe casando com o nome mas miúdo e sozinho: fora.
  assert.equal(S.scoreGameFolder({ folderName: 'Jogo Solto',
    files: [f('JogoSolto.exe', 300000)], dirs: [], parentName: 'Hydra',
    relaxed: true, hydraFolder: true }).isGame, false);
  // Indie pequeno start.exe + dados.dat: dentro.
  assert.equal(S.scoreGameFolder({ folderName: 'Jogo Indie Pequeno',
    files: [f('start.exe', 200000), f('dados.dat', 4000000)], dirs: [],
    parentName: 'Hydra', relaxed: true, hydraFolder: true }).isGame, true);
  // MoonSweepers (Unity): dentro, nome limpo.
  const moon = S.scoreGameFolder({ folderName: 'MoonSweepers',
    files: [f('MoonSweepers.exe', 300000),
      f('resources.assets', 60000000, 'MoonSweepers_Data\\resources.assets')],
    dirs: ['MoonSweepers_Data'], parentName: 'Hydra',
    relaxed: true, hydraFolder: true });
  assert.equal(moon.isGame, true);
  assert.equal(moon.name, 'Moon Sweepers');
  // Unreal em Binaries\Win64: dentro pelo nome + porte.
  assert.equal(S.scoreGameFolder({ folderName: 'Jogo Unreal',
    files: [f('JogoUnreal-Win64-Shipping.exe', 90000000,
      'Binaries\\Win64\\JogoUnreal-Win64-Shipping.exe')],
    dirs: ['Binaries', 'Binaries\\Win64'], parentName: 'Hydra',
    relaxed: true, hydraFolder: true }).isGame, true);
  // Exe casando + muitos arquivos pequenos: dentro.
  const many = [f('JogoMuitos.exe', 300000),
    ...Array.from({ length: 9 }, (_, i) => f(`arquivo${i}.txt`, 1000))];
  assert.equal(S.scoreGameFolder({ folderName: 'Jogo Muitos', files: many,
    dirs: [], parentName: 'Hydra', relaxed: true }).isGame, true);
});
test('pasta genérica usa nome do pai; repack limpa; collect 4 níveis', () => {
  const f = (name, size, rel) => ({ name, size, rel: rel || name });
  for (const generic of ['bin', 'Win64', 'Binaries', 'v1.2', 'versão 2',
    'game', 'build', 'release', 'windows', 'x64']) {
    const scored = S.scoreGameFolder({ folderName: generic,
      files: [f('JogoLegal.exe', 30000000), f('dados.pak', 90000000)],
      dirs: [], parentName: 'Jogo Legal', relaxed: true });
    assert.equal(scored.name, 'Jogo Legal', generic);
    assert.equal(scored.isGame, true, generic);
  }
  // Sem pai utilizável, pasta genérica não vira jogo.
  assert.equal(S.scoreGameFolder({ folderName: 'bin',
    files: [f('qualquer.exe', 30000000), f('dados.pak', 90000000)],
    dirs: [], parentName: 'Games', relaxed: true }).isGame, false);
  assert.equal(S.cleanGameFolderName('Moon.Sweepers-FitGirl'), 'Moon Sweepers');
  assert.equal(S.cleanGameFolderName('Jogo [CODEX]'), 'Jogo');
  const fake = fakeFsFromTree({ 'D:\\': { 'Jogo Fundo': { game: { bin: {
    x64: { 'JogoFundo.exe': 30000000, 'dados.pak': 100000000 } } } } } });
  const { files } = S.collectFolderFiles(fake, 'D:\\Jogo Fundo');
  assert.ok(files.some(x => x.rel === 'game\\bin\\x64\\JogoFundo.exe'),
    files.map(x => x.rel).join(', '));
  const found = S.scanDriveRoots({ env: {}, drives: ['D'], fsImpl: fake,
    includeHydraLibrary: false, includeHydraFolders: false });
  assert.deepEqual(found.map(g => g.name), ['Jogo Fundo']);
});
test('extractHydraLibraryGames: registros, sem token, ferramenta fora', () => {
  const records = S.extractHydraLibraryGames(fx('hydra-library-leveldb.log.txt'));
  assert.deepEqual(records.map(r => r.title),
    ['Moon Sweepers', 'Jogo Biblioteca', 'Jogo Sumido']);
  assert.ok(!JSON.stringify(records).includes('NAO_VAZAR'));
  assert.ok(!JSON.stringify(records).includes('audio-studio-mcp'));
  const moon = records[0];
  assert.equal(moon.objectId, '1234560');
  assert.equal(moon.shop, 'steam');
  assert.equal(moon.executablePath, 'C:\\Hydra\\MoonSweepers\\MoonSweepers.exe');
  assert.equal(moon.installPath, 'C:\\Hydra\\MoonSweepers');
  // downloadPath vira installPath; name/object_id/store são aliases.
  assert.equal(records[1].installPath, 'D:\\JogosBaixados\\JogoBiblioteca');
  assert.equal(records[1].objectId, '999001');
  assert.equal(records[2].shop, 'epic');
  assert.equal(records[2].objectId, 'abc123');
  // JSON aninhado, dedupe por exe e exe relativo fora.
  const nested = S.extractHydraLibraryGames(JSON.stringify({ games: [
    { title: 'Hades', objectId: '1145360', shop: 'steam',
      executablePath: 'D:\\Games\\Hades\\Hades.exe' },
    { title: 'Hades de novo', executablePath: 'd:\\games\\hades\\hades.exe',
      installPath: 'D:\\Games\\Hades' },
    { title: 'Relativo', executablePath: 'pasta\\jogo.exe' },
    { title: 'Sem exe', shop: 'steam' },
  ] }));
  assert.equal(nested.length, 1);
  assert.equal(nested[0].title, 'Hades');
  assert.equal(nested[0].installPath, 'D:\\Games\\Hades');
  assert.deepEqual(S.extractHydraLibraryGames('lixo sem registro'), []);
});
function hydraLibraryFake() {
  const fake = fakeFsFromTree({
    'C:\\': {
      Users: { Erik: { AppData: { Roaming: { hydralauncher: {
        'hydra-db': { '000123.log': 2000 } } } } } },
      Hydra: {
        MoonSweepers: { 'MoonSweepers.exe': 45000000,
          MoonSweepers_Data: { 'resources.assets': 60000000 } },
        'audio-studio-mcp': { 'audio-studio-mcp.exe': 50000000,
          'dados.pak': 90000000 },
        'Jogo Solto': { 'solto.exe': 100000 },
      },
      'audio-studio-mcp': { 'audio-studio-mcp.exe': 50000000,
        'dados.pak': 90000000 },
    },
    'D:\\': {
      JogosBaixados: { JogoBiblioteca: { 'JogoBiblioteca.exe': 30000000 } },
      MeusBaixados: {
        'Jogo Usuario': { 'start.exe': 200000, 'dados.dat': 4000000 },
        'audio-studio-mcp': { 'audio-studio-mcp.exe': 50000000,
          'dados.pak': 90000000 },
        'Solto Usuario': { 'solto.exe': 100000 },
      },
    },
  });
  fake.readFileSync = p => {
    if (/hydralauncher\\hydra-db\\000123\.log$/i.test(p)) {
      return fx('hydra-library-leveldb.log.txt');
    }
    throw new Error('ENOENT');
  };
  return fake;
}
const HYDRA_ENV = { APPDATA: 'C:\\Users\\Erik\\AppData\\Roaming',
  USERPROFILE: 'C:\\Users\\Erik' };
test('scanHydraLibrary: exe existente entra, sumido/ferramenta fora, sem token', () => {
  const fake = hydraLibraryFake();
  const found = S.scanHydraLibrary(HYDRA_ENV, fake);
  assert.deepEqual(found.map(g => g.name), ['Moon Sweepers', 'Jogo Biblioteca']);
  assert.ok(!JSON.stringify(found).includes('NAO_VAZAR'));
  const moon = found[0];
  assert.equal(moon.id, 'scan:c:\\hydra\\moonsweepers\\moonsweepers.exe');
  assert.equal(moon.source, 'scan');
  assert.equal(moon.appid, '1234560');
  assert.equal(moon.installed, true);
  assert.equal(moon.installLocation, 'C:\\Hydra\\MoonSweepers');
  assert.equal(moon.executable, 'C:\\Hydra\\MoonSweepers\\MoonSweepers.exe');
  assert.ok(moon.signals.includes('hydra-library'));
  assert.equal(moon.confidence, 'high');
  assert.equal(moon.cover, '');
  // Remoção lembrada vale.
  const again = S.scanHydraLibrary(HYDRA_ENV, fake,
    { removed: [S.removedKey(moon)] });
  assert.deepEqual(again.map(g => g.name), ['Jogo Biblioteca']);
  // Sem existsSync no fs, registro entra mesmo sem conferir o exe;
  // loja não-Steam não vira appid.
  const noExists = hydraLibraryFake();
  noExists.existsSync = undefined;
  const all = S.scanHydraLibrary(HYDRA_ENV, noExists);
  const sumido = all.find(g => g.name === 'Jogo Sumido');
  assert.ok(sumido, all.map(g => g.name).join(', '));
  assert.equal(sumido.appid, '');
});
test('scanDriveRoots v0.4.7: biblioteca 1º, pasta do usuário, ferramenta fora', () => {
  const fake = hydraLibraryFake();
  const found = S.scanDriveRoots({ env: HYDRA_ENV, drives: ['C', 'D'],
    fsImpl: fake, extraFolders: ['D:\\MeusBaixados'] });
  const names = found.map(g => g.name);
  assert.ok(names.includes('Moon Sweepers'), names.join(', '));
  assert.ok(names.includes('Jogo Biblioteca'), names.join(', '));
  assert.ok(names.includes('Jogo Usuario'), names.join(', '));
  for (const bad of ['audio-studio-mcp', 'Jogo Solto', 'Solto Usuario',
    'Jogo Sumido']) {
    assert.ok(!names.includes(bad), `${bad} não devia entrar: ${names.join(', ')}`);
  }
  // Moon uma vez só, pela biblioteca (dedupe por exe com o resto).
  const moons = found.filter(g => g.name === 'Moon Sweepers');
  assert.equal(moons.length, 1);
  assert.ok(moons[0].signals.includes('hydra-library'));
  const usuario = found.find(g => g.name === 'Jogo Usuario');
  assert.ok(usuario.signals.includes('pasta-do-usuario'));
  assert.ok(!usuario.signals.includes('hydra-downloads'));
  // Rescan aceita biblioteca e pasta do usuário fora de pasta conhecida.
  const out = S.replaceScanGames([], found,
    { roots: S.knownGameFolderRoots(HYDRA_ENV), env: HYDRA_ENV });
  for (const ok of ['Moon Sweepers', 'Jogo Biblioteca', 'Jogo Usuario']) {
    assert.ok(out.some(g => g.name === ok), ok);
  }
  // Pasta do usuário pode ser o próprio jogo; lista vazia, nada.
  const single = S.scanUserFolders({ env: HYDRA_ENV, fsImpl: fake,
    folders: ['D:\\MeusBaixados\\Jogo Usuario'] });
  assert.deepEqual(single.map(g => g.name), ['Jogo Usuario']);
  assert.ok(single[0].signals.includes('pasta-do-usuario'));
  const vazio = S.scanUserFolders({ env: HYDRA_ENV, fsImpl: fake });
  assert.equal(vazio.length, 0);
  assert.equal(vazio.stats.found, 0);
  assert.equal(vazio.stats.truncated, false);
});
test('rescan v0.4.7: remove audio-studio-mcp, renomeia MoonSweepers', () => {
  const roots = S.knownGameFolderRoots(HYDRA_ENV);
  const audio = { id: 'scan:c:\\hydra\\audio-studio-mcp\\audio-studio-mcp.exe',
    source: 'scan', name: 'audio-studio-mcp',
    installLocation: 'C:\\Hydra\\audio-studio-mcp',
    executable: 'C:\\Hydra\\audio-studio-mcp\\audio-studio-mcp.exe',
    signals: ['hydra-downloads'], confidence: 'high' };
  const previous = [audio,
    { id: 'scan:c:\\hydra\\moonsweepers\\moonsweepers.exe', source: 'scan',
      name: 'MoonSweepers', installLocation: 'C:\\Hydra\\MoonSweepers',
      executable: 'C:\\Hydra\\MoonSweepers\\MoonSweepers.exe',
      appid: '1234560', cover: 'https://cdn/moon.jpg' }];
  const next = [audio,
    { id: 'scan:c:\\hydra\\moonsweepers\\moonsweepers.exe', source: 'scan',
      name: 'MoonSweepers', installLocation: 'C:\\Hydra\\MoonSweepers',
      executable: 'C:\\Hydra\\MoonSweepers\\MoonSweepers.exe',
      signals: ['hydra-library'], confidence: 'high' },
    { id: 'scan:u', source: 'scan', name: 'Jogo Usuario',
      installLocation: 'C:\\Users\\Erik\\Downloads\\MeusJogos\\Jogo Usuario',
      executable: 'C:\\Users\\Erik\\Downloads\\MeusJogos\\Jogo Usuario\\start.exe',
      signals: ['pasta-do-usuario'], confidence: 'high' },
    { id: 'scan:l', source: 'scan', name: 'Jogo Biblioteca',
      installLocation: 'D:\\Qualquer\\JogoBiblioteca',
      executable: 'D:\\Qualquer\\JogoBiblioteca\\JogoBiblioteca.exe',
      signals: ['hydra-library'], confidence: 'high' },
    // Registro com installLocation em AppData mas exe fora: entra.
    { id: 'scan:r', source: 'scan', name: 'Jogo Registro',
      installLocation: 'C:\\Users\\Erik\\AppData\\Roaming\\hydralauncher\\registro',
      executable: 'D:\\Jogos\\JogoRegistro\\JogoRegistro.exe',
      signals: ['hydra-library'], confidence: 'high' },
    // Exe dentro de AppData: fora mesmo com sinal da biblioteca.
    { id: 'scan:a', source: 'scan', name: 'Jogo AppData',
      installLocation: 'D:\\Jogos\\JogoAppData',
      executable: 'C:\\Users\\Erik\\AppData\\Local\\JogoAppData\\JogoAppData.exe',
      signals: ['hydra-library'], confidence: 'high' },
    // Nome inocente com exe de ferramenta: fora.
    { id: 'scan:t', source: 'scan', name: 'Jogo Legal',
      installLocation: 'C:\\Games\\Jogo Legal',
      executable: 'C:\\Games\\Jogo Legal\\audio-studio-mcp.exe' },
  ];
  const out = S.replaceScanGames(previous, next, { roots, env: HYDRA_ENV });
  assert.deepEqual(out.map(g => g.name),
    ['Moon Sweepers', 'Jogo Usuario', 'Jogo Biblioteca', 'Jogo Registro']);
  // Arte/appid herdados do mesmo jogo; nome grudado renomeado.
  assert.equal(out[0].appid, '1234560');
  assert.equal(out[0].cover, 'https://cdn/moon.jpg');
  // Só em previous (rescan vazio): some também.
  assert.deepEqual(S.replaceScanGames(previous, [], { roots, env: HYDRA_ENV }), []);
  // Nome com espaço não muda; nome de loja não é renomeado aqui.
  const spaced = S.replaceScanGames([], [{ id: 'scan:s', source: 'scan',
    name: 'Moon Sweepers', installLocation: 'C:\\Games\\MoonSweepers',
    executable: 'C:\\Games\\MoonSweepers\\MoonSweepers.exe' }],
    { roots, env: HYDRA_ENV });
  assert.equal(spaced[0].name, 'Moon Sweepers');
  const store = S.replaceScanGames([], [{ id: 'steam:1', source: 'steam',
    name: 'MoonSweepers', installLocation: 'C:\\Games\\MoonSweepers',
    executable: 'C:\\Games\\MoonSweepers\\MoonSweepers.exe' }],
    { roots, env: HYDRA_ENV });
  assert.equal(store[0].name, 'MoonSweepers');
});

// ---------- v0.4.8: varredura funda, limites, dedupe estável ----------
test('pasta do usuário funda: categoria, vários jogos, exe enterrado, ferramenta fora', () => {
  const fake = fakeFsFromTree(JSON.parse(fx('deep-tree.json')));
  const progress = [];
  const found = S.scanUserFolders({ env: { USERPROFILE: 'C:\\Users\\Erik' },
    fsImpl: fake, folders: ['D:\\Meus Jogos'],
    onProgress: p => progress.push(p) });
  const names = found.map(g => g.name);
  // Fundo em categoria\subcategoria, cadeia a\b\c\d\e\f, vários jogos
  // dentro da mesma pasta-mãe (Pacote + Jogo Um + Jogo Dois), exe em
  // Binaries\Win64 e em game\bin\x64, indie pequeno com dados.
  for (const ok of ['Jogo Fundo', 'Pacote', 'Jogo Um', 'Jogo Dois',
    'Jogo Sete', 'Jogo Indie']) {
    assert.ok(names.includes(ok), `${ok} devia entrar: ${names.join(', ')}`);
  }
  for (const bad of ['audio-studio-mcp', 'Instalador Legal', 'So Ajudante',
    'Categoria', 'Coleção', 'a']) {
    assert.ok(!names.includes(bad), `${bad} não devia entrar: ${names.join(', ')}`);
  }
  const fundo = found.find(g => g.name === 'Jogo Fundo');
  assert.match(fundo.executable, /Binaries\\Win64\\JogoFundo-Win64-Shipping\.exe$/);
  assert.equal(fundo.installLocation,
    'D:\\Meus Jogos\\Categoria\\Subcategoria\\Profundo\\Jogo Fundo');
  const dois = found.find(g => g.name === 'Jogo Dois');
  assert.match(dois.executable, /game\\bin\\x64\\JogoDois\.exe$/);
  assert.ok(found.every(g => g.signals.includes('pasta-do-usuario')));
  // Junction p/ a própria raiz: não seguiu (sem loop), contou no stats.
  assert.ok(found.stats.symlinksSkipped >= 1, JSON.stringify(found.stats));
  assert.equal(found.stats.truncated, false);
  assert.equal(found.stats.found, found.length);
  // Progresso p/ o main mostrar: raiz, achados e fim.
  assert.ok(progress.some(p => p.phase === 'root'));
  assert.ok(progress.some(p => p.phase === 'found'));
  assert.equal(progress[progress.length - 1].phase, 'done');
  // Remoção lembrada continua valendo fundo.
  const again = S.scanUserFolders({ env: {}, fsImpl: fake,
    folders: ['D:\\Meus Jogos'], removed: [S.removedKey(fundo)] });
  assert.ok(!again.some(g => g.name === 'Jogo Fundo'));
  assert.ok(again.some(g => g.name === 'Jogo Sete'));
  // Rescan aceita tudo que a pasta do usuário achou.
  const out = S.replaceScanGames([], found,
    { roots: S.knownGameFolderRoots({}), env: {} });
  assert.deepEqual(out.map(g => g.name).sort(), names.slice().sort());
});
test('varredura automática funda: disco fundo entra, sistema/Desktop/Downloads fora', () => {
  const fake = fakeFsFromTree(JSON.parse(fx('deep-tree.json')));
  const found = S.scanDriveRoots({ env: { USERPROFILE: 'C:\\Users\\Erik' },
    drives: ['C'], fsImpl: fake,
    includeHydraLibrary: false, includeHydraFolders: false });
  const names = found.map(g => g.name);
  // C:\Biblioteca\Repacks\2024\Extra\Jogo Profundo Dois (5 níveis).
  assert.ok(names.includes('Jogo Profundo Dois'), names.join(', '));
  for (const bad of ['Jogo Escondido PF', 'Jogo Desktop', 'Jogo Downloads']) {
    assert.ok(!names.includes(bad), `${bad} não devia entrar: ${names.join(', ')}`);
  }
  // Mas pasta escolhida explicitamente pode ser Desktop/Downloads.
  const chosen = S.scanUserFolders({ env: { USERPROFILE: 'C:\\Users\\Erik' },
    fsImpl: fake, folders: ['C:\\Users\\Erik\\Desktop',
      'C:\\Users\\Erik\\Downloads'] });
  assert.deepEqual(chosen.map(g => g.name).sort(),
    ['Jogo Desktop', 'Jogo Downloads']);
});
test('varredura com teto: pasta gigante corta com stats, sem travar nem loop', () => {
  const tree = { 'D:\\': { Gigante: {} } };
  for (let i = 0; i < 200; i++) {
    tree['D:\\'].Gigante[`Pasta ${i}`] = {
      [`Jogo${i}.exe`]: 30000000, 'dados.pak': 90000000,
      Sub: { 'arquivo.txt': 1000 },
    };
  }
  const fake = fakeFsFromTree(tree);
  const byDirs = S.scanUserFolders({ env: {}, fsImpl: fake,
    folders: ['D:\\Gigante'], maxDirs: 60 });
  assert.equal(byDirs.stats.truncated, true);
  assert.equal(byDirs.stats.truncateReason, 'pastas');
  assert.ok(byDirs.length > 0 && byDirs.length < 200);
  // Teto de tempo com relógio injetado.
  let t = 1000000;
  const byTime = S.scanUserFolders({ env: {}, fsImpl: fake,
    folders: ['D:\\Gigante'], maxMs: 5000, now: () => (t += 1000) });
  assert.equal(byTime.stats.truncated, true);
  assert.equal(byTime.stats.truncateReason, 'tempo');
  // Teto de candidatos.
  const byCount = S.scanUserFolders({ env: {}, fsImpl: fake,
    folders: ['D:\\Gigante'], maxCandidates: 5 });
  assert.equal(byCount.length, 5);
  // scanFolderTree devolve { games, stats } p/ integração nova.
  const deep = S.scanFolderTree({ env: {}, fsImpl: fake,
    roots: ['D:\\Gigante'], mode: 'relaxed', maxCandidates: 3 });
  assert.equal(deep.games.length, 3);
  assert.equal(deep.stats.found, 3);
});
test('dedupe estável: conta x scan, Epic instalado, DOOM x DOOM, DLC x base', () => {
  // Cópia scan sem appid + cópia da conta do mesmo jogo: uma só, com
  // appid/horas completados pelo duplicado descartado.
  const merged = S.dedupeGames([
    [{ id: 'scan:x', source: 'scan', name: 'Hades',
      installLocation: 'C:\\Hydra\\Hades', executable: 'C:\\Hydra\\Hades\\Hades.exe' }],
    [{ id: 'steam:1145360', accountKey: 'steam:1145360', source: 'steam',
      appid: '1145360', name: 'Hades', accountPlaytimeMinutes: 900 }],
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, 'Hades');
  assert.equal(merged[0].appid, '1145360');
  assert.equal(merged[0].accountPlaytimeMinutes, 900);
  // Conta ainda provisória casa pela chave estável quando o scan já
  // tem appid (arte/biblioteca Hydra): nome real do scan vence.
  const prov = S.dedupeGames([
    [{ id: 'scan:x', source: 'scan', name: 'Hades', appid: '1145360',
      installLocation: 'C:\\Hydra\\Hades' }],
    [{ id: 'steam:1145360', accountKey: 'steam:1145360', source: 'steam',
      appid: '1145360', name: 'Jogo Steam 1145360', namePending: true }],
  ]);
  assert.equal(prov.length, 1);
  assert.equal(prov[0].name, 'Hades');
  // Epic instalado (manifesto) x conta: casa por namespace+catalogItemId
  // mesmo com nome/id diferentes; instalado (loja) vence.
  const epic = S.dedupeGames([
    [{ id: 'epic:Fortnite', source: 'epic', appid: 'Fortnite', name: 'Fortnite',
      namespace: 'fn', catalogItemId: 'abc123', installed: true,
      installLocation: 'D:\\Epic\\Fortnite' }],
    [{ id: 'epic:fn:abc123', accountKey: 'epic:fn:abc123', source: 'epic',
      appid: '', name: 'Fortnite Battle Royale', namespace: 'fn',
      catalogItemId: 'abc123', cover: 'https://cdn/fn.jpg' }],
  ]);
  assert.equal(epic.length, 1);
  assert.equal(epic[0].installed, true);
  assert.equal(epic[0].cover, 'https://cdn/fn.jpg');
  // Mesmo nome, appids diferentes: jogos distintos, os dois ficam.
  const doom = S.dedupeGames([[
    { id: 'steam:2280', accountKey: 'steam:2280', source: 'steam',
      appid: '2280', name: 'DOOM' },
    { id: 'steam:379720', accountKey: 'steam:379720', source: 'steam',
      appid: '379720', name: 'DOOM' },
  ]]);
  assert.equal(doom.length, 2);
  // DLC e base de mesmo nome não se apagam (groupDlcs agrupa depois).
  const dlc = S.dedupeGames([[
    { id: 'steam:730', source: 'steam', appid: '730', name: 'Jogo X' },
    { id: 'steam:731', source: 'steam', appid: '731', name: 'Jogo X',
      isDlc: true, type: 'dlc', parentAppid: '730' },
  ]]);
  assert.equal(dlc.length, 2);
  // Remoção lembrada nunca esconde jogo de loja/conta, só scan/manual.
  const removed = [S.removedKey({ id: 'steam:730', source: 'steam',
    name: 'Counter-Strike 2' })];
  const kept = S.dedupeGames([[
    { id: 'steam:730', source: 'steam', appid: '730', name: 'Counter-Strike 2' },
    { id: 'scan:y', source: 'scan', name: 'Counter-Strike 2',
      installLocation: 'C:\\Games\\CS2' },
  ]], removed);
  assert.deepEqual(kept.map(g => g.id), ['steam:730']);
});
test('rescan: pasta do usuário em AppData entra; biblioteca Hydra não', () => {
  const roots = S.knownGameFolderRoots(HYDRA_ENV);
  const out = S.replaceScanGames([], [
    { id: 'scan:u2', source: 'scan', name: 'Jogo Escolhido',
      installLocation: 'C:\\Users\\Erik\\AppData\\Local\\MeusJogos\\JogoEscolhido',
      executable: 'C:\\Users\\Erik\\AppData\\Local\\MeusJogos\\JogoEscolhido\\JogoEscolhido.exe',
      signals: ['pasta-do-usuario'], confidence: 'high' },
    { id: 'scan:l2', source: 'scan', name: 'Jogo Registro AppData',
      installLocation: 'C:\\Users\\Erik\\AppData\\Local\\JogoRegistro',
      executable: 'C:\\Users\\Erik\\AppData\\Local\\JogoRegistro\\JogoRegistro.exe',
      signals: ['hydra-library'], confidence: 'high' },
  ], { roots, env: HYDRA_ENV });
  assert.deepEqual(out.map(g => g.name), ['Jogo Escolhido']);
});
