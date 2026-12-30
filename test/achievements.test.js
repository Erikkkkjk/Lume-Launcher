const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const H = require('../src/lib/achievements');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');

test('Goldberg JSON: desbloqueadas, travadas e horário', () => {
  const list = H.parseGoldbergJson(fx('goldberg-achievements.json'));
  assert.equal(list.length, 3);
  assert.equal(list.filter(a => a.achieved).length, 2);
  assert.equal(list[0].unlockTime, 1798000100);
  assert.deepEqual(H.parseGoldbergJson('quebrado'), []);
  const arr = H.parseGoldbergJson('[{"name":"ACH_X","earned":true,"earned_time":5}]');
  assert.deepEqual(arr, [{ apiName: 'ACH_X', achieved: true, unlockTime: 5 }]);
});
test('CODEX INI: seção por conquista', () => {
  const list = H.parseAchievementsIni(fx('codex-achievements.ini'));
  assert.deepEqual(list.map(a => [a.apiName, a.achieved]),
    [['ACH_FIRST_BLOOD', true], ['ACH_BOSS_SLAYER', false]]);
  assert.equal(list[0].unlockTime, 1798000100);
});
test('RUNE INI: seção única com ACH=1', () => {
  const list = H.parseAchievementsIni(fx('rune-achievements.ini'));
  assert.equal(list.filter(a => a.achieved).length, 2);
  assert.equal(list.find(a => a.apiName === 'ACH_SECRET_ENDING').achieved, false);
});
test('merge + diff: desbloqueio novo detectado', () => {
  const before = H.parseAchievementsIni(fx('codex-achievements.ini'));
  const after = H.mergeAchievements([before, H.parseAchievementsIni(fx('rune-achievements.ini'))]);
  assert.deepEqual(H.diffUnlocked(before, after).map(a => a.apiName), ['ACH_BOSS_SLAYER']);
});
test('caminhos candidatos cobrem emuladores conhecidos', () => {
  const files = H.candidateFiles(
    { APPDATA: 'C:\\Users\\Erik\\AppData\\Roaming', PUBLIC: 'C:\\Users\\Public' },
    '1245620', 'C:\\Games\\Elden Ring');
  assert.ok(files.some(f => f.includes('Goldberg SteamEmu Saves\\1245620\\achievements.json')));
  assert.ok(files.some(f => f.includes('Documents\\Steam\\CODEX\\1245620\\achievements.ini')));
  assert.ok(files.some(f => f.includes('Documents\\Steam\\RUNE\\1245620')));
  assert.ok(files.some(f => f === 'C:\\Games\\Elden Ring\\achievements.ini'));
});
test('readLocalAchievements lê só o que existe (fs falso)', () => {
  const fake = { readFileSync: p => {
    if (p.endsWith('Steam\\CODEX\\730\\achievements.ini')) return fx('codex-achievements.ini');
    throw new Error('ENOENT');
  } };
  const { list, files } = H.readLocalAchievements(
    { PUBLIC: 'C:\\Users\\Public' }, '730', '', fake);
  assert.equal(files.length, 1);
  assert.equal(list.filter(a => a.achieved).length, 1);
});
test('Goldberg JSON enxuto {ACH: true} e earned_time sem earned', () => {
  assert.deepEqual(H.parseGoldbergJson('{"ACH_A": true, "ACH_B": false, "ACH_C": 1}'),
    [{ apiName: 'ACH_A', achieved: true, unlockTime: null },
     { apiName: 'ACH_B', achieved: false, unlockTime: null },
     { apiName: 'ACH_C', achieved: true, unlockTime: null }]);
  const list = H.parseGoldbergJson('{"ACH_D": {"earned_time": 1798000100}}');
  assert.deepEqual(list, [{ apiName: 'ACH_D', achieved: true, unlockTime: 1798000100 }]);
});
test('caminhos candidatos: variantes reais dos emuladores', () => {
  const files = H.candidateFiles({
    APPDATA: 'C:\\Users\\Erik\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\Users\\Erik\\AppData\\Local',
    PUBLIC: 'C:\\Users\\Public', ProgramData: 'C:\\ProgramData',
    USERPROFILE: 'C:\\Users\\Erik',
  }, '1245620', 'C:\\Games\\Elden Ring');
  const has = frag => files.some(f => f.toLowerCase().includes(frag.toLowerCase()));
  assert.ok(has('Local\\GSE Saves\\1245620\\achievements.json'));
  assert.ok(has('Roaming\\Goldberg SteamEmu Saves\\1245620\\Stats\\achievements.json'));
  assert.ok(has('Public\\Documents\\Steam\\CODEX\\1245620\\achievements.ini'));
  assert.ok(has('Public\\Documents\\RUNE\\1245620\\achievements.ini'));
  assert.ok(has('Roaming\\EMPRESS\\1245620\\achievements.ini'));
  assert.ok(has('ProgramData\\OnlineFix\\1245620\\achievements.ini'));
  assert.ok(has('Documents\\ALI213\\1245620\\Stats\\achievements.ini'));
  assert.ok(has('Documents\\3DM\\1245620\\achievements.ini'));
  assert.ok(has('Elden Ring\\steam_settings\\achievements.json'));
  assert.ok(has('Elden Ring\\stats\\achievements.ini'));
  assert.ok(has('Elden Ring\\OnlineFix.ini'));
});
test('discoverLocalAchievementAppIds varre bases e só traz quem tem arquivo', () => {
  const dirs = {
    'C:\\Users\\Public\\Documents\\Steam\\CODEX': ['1245620', '730', 'lixo'],
    'C:\\Users\\Erik\\AppData\\Roaming\\Goldberg SteamEmu Saves': ['1145360'],
    'C:\\ProgramData\\OnlineFix': ['999999'],
  };
  const existing = new Set([
    'c:\\users\\public\\documents\\steam\\codex\\1245620\\achievements.ini',
    'c:\\users\\erik\\appdata\\roaming\\goldberg steamemu saves\\1145360\\achievements.json',
    // 730: pasta existe mas sem arquivo de conquista -> fora.
    // 999999: idem -> fora.
  ]);
  const fake = {
    readdirSync: p => {
      if (!(p in dirs)) throw new Error('ENOENT');
      return dirs[p].map(name => ({ name, isDirectory: () => true }));
    },
    existsSync: p => existing.has(p.toLowerCase()),
  };
  const found = H.discoverLocalAchievementAppIds({
    APPDATA: 'C:\\Users\\Erik\\AppData\\Roaming',
    PUBLIC: 'C:\\Users\\Public', ProgramData: 'C:\\ProgramData',
  }, fake);
  assert.deepEqual(Object.keys(found).sort(), ['1145360', '1245620']);
  assert.match(found['1245620'][0], /CODEX\\1245620\\achievements\.ini$/);
  assert.deepEqual(H.discoverLocalAchievementAppIds({}, fake), {});
});
