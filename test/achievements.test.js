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

// ---------- v0.4.5: Hydra DB, SKIDROW, appid na pasta, motivo ----------
test('SKIDROW INI: State=1 é desbloqueio', () => {
  const list = H.parseAchievementsIni(fx('skidrow-achievements.ini'));
  assert.deepEqual(list.map(a => [a.apiName, a.achieved]),
    [['ACH_FIRST_BLOOD', true], ['ACH_BOSS_SLAYER', false]]);
  assert.equal(list[0].unlockTime, 1798000100);
});
test('Hydra LevelDB: extrai gameAchievements sem vazar auth', () => {
  const byAppid = H.parseHydraAchievementsText(fx('hydra-leveldb.log.txt'));
  assert.deepEqual(Object.keys(byAppid), ['1145360']);
  const list = byAppid['1145360'];
  assert.equal(list.length, 2);
  assert.equal(list[0].achieved, true);
  assert.equal(list[0].name, 'Primeiro Sangue');
  assert.match(list[0].icon, /abc\.jpg$/);
  assert.equal(list[1].achieved, false);
  assert.ok(!JSON.stringify(byAppid).includes('NAO_VAZAR'));
  assert.deepEqual(H.parseHydraAchievementsText('lixo sem nada'), {});
});
test('readHydraAchievements lê AppData do Hydra (fs falso)', () => {
  const logPath = 'C:\\Users\\Erik\\AppData\\Roaming\\hydralauncher\\hydra-db\\000003.log';
  const dirs = {
    'C:\\Users\\Erik\\AppData\\Roaming\\hydralauncher': [
      { name: 'hydra-db', isDirectory: () => true }],
    'C:\\Users\\Erik\\AppData\\Roaming\\hydralauncher\\hydra-db': [
      { name: '000003.log', isDirectory: () => false }],
  };
  const fake = {
    readdirSync: p => {
      if (!(p in dirs)) throw new Error('ENOENT');
      return dirs[p];
    },
    statSync: p => ({ size: p === logPath ? 2048 : 0 }),
    readFileSync: p => {
      if (p === logPath) return fx('hydra-leveldb.log.txt');
      throw new Error('ENOENT');
    },
  };
  const env = { APPDATA: 'C:\\Users\\Erik\\AppData\\Roaming' };
  const res = H.readHydraAchievements(env, '1145360', fake);
  assert.equal(res.found, true);
  assert.equal(res.list.filter(a => a.achieved).length, 1);
  const miss = H.readHydraAchievements(env, '730', fake);
  assert.equal(miss.found, false);
  assert.match(miss.reason, /Hydra/);
  assert.deepEqual(Object.keys(H.discoverHydraAchievementAppIds(env, fake)), ['1145360']);
});
test('appid na pasta do jogo + motivo quando não há fonte', () => {
  const files = {
    'c:\\hydra\\moonsweepers\\steam_settings\\steam_appid.txt': '1234560\n',
  };
  const fake = {
    readFileSync: p => {
      const hit = files[p.toLowerCase()];
      if (hit === undefined) throw new Error('ENOENT');
      return hit;
    },
    readdirSync: () => { throw new Error('ENOENT'); },
  };
  assert.equal(H.detectAppIdInInstallDir('C:\\Hydra\\MoonSweepers', fake), '1234560');
  const res = H.readLocalAchievements({}, '', 'C:\\Hydra\\MoonSweepers', fake);
  assert.equal(res.appid, '1234560');
  assert.equal(res.list.length, 0);
  assert.match(res.reason, /emuladores/);
  assert.match(res.reason, /Hydra/);
  assert.deepEqual(res.summary, { unlocked: 0, total: 0 });
});
test('readLocalAchievements junta emulador + Hydra pelo appid', () => {
  const env = { APPDATA: 'C:\\Users\\Erik\\AppData\\Roaming', PUBLIC: 'C:\\Users\\Public' };
  const logPath = 'C:\\Users\\Erik\\AppData\\Roaming\\hydralauncher\\hydra-db\\000003.log';
  const fake = {
    readdirSync: p => {
      const dirs = {
        'C:\\Users\\Erik\\AppData\\Roaming\\hydralauncher': [{ name: 'hydra-db', isDirectory: () => true }],
        'C:\\Users\\Erik\\AppData\\Roaming\\hydralauncher\\hydra-db': [{ name: '000003.log', isDirectory: () => false }],
      };
      if (!(p in dirs)) throw new Error('ENOENT');
      return dirs[p];
    },
    statSync: p => ({ size: p === logPath ? 2048 : 0 }),
    readFileSync: p => {
      if (p === logPath) return fx('hydra-leveldb.log.txt');
      if (p.toLowerCase().endsWith('steam\\codex\\1145360\\achievements.ini')) {
        return fx('codex-achievements.ini');
      }
      throw new Error('ENOENT');
    },
  };
  const res = H.readLocalAchievements(env, '1145360', 'C:\\Hydra\\Hades', fake);
  assert.deepEqual(res.sources.map(s => s.kind).sort(), ['emulator', 'hydra']);
  assert.equal(res.summary.total, 2);
  assert.equal(res.summary.unlocked, 1);
  assert.equal(res.reason, '');
});
