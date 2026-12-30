const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const S = require('../src/lib/scan');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');

test('registro: parse de reg query /s e heurística de candidatos', () => {
  const entries = S.parseRegUninstall(fx('registry-uninstall.txt'));
  assert.equal(entries.length, 5);
  const cands = S.registryCandidates(entries);
  // Fora: vcredist, Discord, update do Windows — e CS2: registro sem exe e
  // fora de pasta de jogos não vira jogo sozinho (a loja já traz o CS2).
  // Dentro: Hades em C:\Games (confiança alta).
  assert.deepEqual(cands.map(c => c.name), ['Hades']);
  const hades = cands[0];
  assert.equal(hades.confidence, 'high');
  assert.ok(hades.signals.includes('games-folder'));
  assert.equal(hades.executable, 'C:\\Games\\Hades\\Hades.exe');
  assert.ok(hades.sizeBytes > 100 * 1024 * 1024);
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
test('registro: utilitário grande fora, jogo em Games dentro, medium com sinais', () => {
  const GB_KB = 2 * 1024 * 1024; // EstimatedSize em KB (2GB)
  const entries = [
    // Utilitário grande com exe casando: NOT_GAME barra.
    { displayName: 'CapCut', installLocation: 'C:\\Program Files\\CapCut',
      displayIcon: 'C:\\Program Files\\CapCut\\CapCut.exe', estimatedSizeKB: GB_KB,
      publisher: 'ByteDance' },
    { displayName: 'Notion', installLocation: 'C:\\Users\\Erik\\AppData\\Local\\Notion',
      displayIcon: 'C:\\Users\\Erik\\AppData\\Local\\Notion\\Notion.exe',
      estimatedSizeKB: GB_KB, publisher: 'Notion Labs' },
    { displayName: 'Dolphin', installLocation: 'C:\\Program Files\\Dolphin',
      displayIcon: 'C:\\Program Files\\Dolphin\\Dolphin.exe', estimatedSizeKB: GB_KB },
    // Programa qualquer grande em Program Files, exe sem casar com o nome: fora.
    { displayName: 'Editor de Fotos Pro', installLocation: 'C:\\Program Files\\FotoPro',
      displayIcon: 'C:\\Program Files\\FotoPro\\fp.exe', estimatedSizeKB: GB_KB,
      publisher: 'FotoPro Inc' },
    // Publisher de utilitário barra o medium mesmo com sinais.
    { displayName: 'Creative Cloud', installLocation: 'C:\\Program Files\\Creative',
      displayIcon: 'C:\\Program Files\\Creative\\Creative.exe', estimatedSizeKB: GB_KB,
      publisher: 'Adobe Inc.' },
    // Jogo de verdade fora de pasta de jogos: medium (grande + exe casando).
    { displayName: 'Baldur\'s Gate 3', installLocation: 'D:\\BG3',
      displayIcon: 'D:\\BG3\\bin\\bg3.exe', estimatedSizeKB: 100 * 1024 * 1024,
      publisher: 'Larian Studios' },
    // Jogo em pasta de jogos sem DisplayIcon nem tamanho: high mesmo assim.
    { displayName: 'Jogo de Fora', installLocation: 'C:\\Games\\Jogo de Fora',
      displayIcon: '', estimatedSizeKB: 0 },
    // Pequeno demais conhecido, mesmo em Games: fora.
    { displayName: 'Mini App', installLocation: 'C:\\Games\\Mini App',
      displayIcon: 'C:\\Games\\Mini App\\Mini App.exe', estimatedSizeKB: 1024 },
    // Pasta de sistema: fora.
    { displayName: 'Coisa do Sistema', installLocation: 'C:\\Windows\\Coisa',
      displayIcon: 'C:\\Windows\\Coisa\\Coisa.exe', estimatedSizeKB: GB_KB },
  ];
  const cands = S.registryCandidates(entries);
  assert.deepEqual(cands.map(c => [c.name, c.confidence]),
    [['Baldur\'s Gate 3', 'medium'], ['Jogo de Fora', 'high']]);
  assert.equal(cands[0].executable, 'D:\\BG3\\bin\\bg3.exe');
  assert.ok(cands[0].signals.includes('exe-name-match'));
  assert.equal(cands[1].executable, ''); // main escolhe com pickExe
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
