const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const H = require('../src/lib/achievements');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');
const fxj = n => JSON.parse(fx(n));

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
  // Appid sem registro no Hydra: não inventa lista nem total.
  assert.equal(H.readHydraAchievements(env, '999999', fake).found, false);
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
  assert.deepEqual(res.summary, { unlocked: 0, total: 0, totalKnown: false });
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

// ---------- v0.4.6: total real via schema público, nunca inferido ----------
test('schema público: parse de achieveRow com bloqueadas e ícones', () => {
  const schema = H.parseSteamAchievementSchemaPage(fx('steam-achievements-schema.html'));
  assert.equal(schema.length, 5);
  assert.deepEqual(schema.map(d => d.name),
    ['Primeiro Sangue', 'Caçador de Chefes', 'Final Secreto', 'Varredor Lunar', 'Sem Dano']);
  assert.equal(schema[0].description, 'Derrote o primeiro chefe & avance');
  assert.match(schema[0].icon, /aaa111\.jpg$/);
  assert.match(schema[0].iconGray, /aaa111_gray\.jpg$/); // derivado do colorido
  assert.match(schema[1].icon, /bbb222\.jpg$/); // derivado do cinza
  assert.match(schema[1].iconGray, /bbb222_gray\.jpg$/);
  assert.ok(schema.every(d => d.achieved === false));
  // Página de login/erro não vira schema (total nunca inventado).
  assert.deepEqual(H.parseSteamAchievementSchemaPage(fx('steam-achievements-login.html')), []);
  assert.deepEqual(H.parseSteamAchievementSchemaPage(''), []);
});
test('cruzamento schema x local: nome, englishName, ícone e sem par', () => {
  const schema = H.parseSteamAchievementSchemaPage(fx('steam-achievements-schema.html'));
  schema[1].englishName = 'Boss Slayer';
  const local = [
    // Casa pelo nome exibido local (Hydra traz displayName).
    { apiName: 'ACH_FIRST_BLOOD', name: 'Primeiro Sangue', achieved: true, unlockTime: 111 },
    // Casa pelo englishName (apiName do emulador é em inglês).
    { apiName: 'ACH_BOSS_SLAYER', achieved: true, unlockTime: 222 },
    // Casa pelo arquivo do ícone.
    { apiName: 'ACH_XYZ', achieved: true, unlockTime: 333,
      icon: 'https://cdn.example/apps/1234560/ddd444.jpg' },
    // Sem par no schema: não some, entra no total.
    { apiName: 'ACH_EXTRA', achieved: true, unlockTime: 444 },
    { apiName: 'ACH_FINAL_SECRETO', achieved: false, unlockTime: null },
  ];
  const merged = H.mergeSchemaWithLocal(schema, local);
  assert.equal(merged.schemaFound, true);
  assert.equal(merged.total, 6); // 5 defs + 1 sem par
  assert.equal(merged.unlocked, 4);
  assert.deepEqual(merged.summary, { unlocked: 4, total: 6, totalKnown: true });
  const byName = Object.fromEntries(merged.list.map(a => [a.name, a]));
  assert.equal(byName['Primeiro Sangue'].achieved, true);
  assert.equal(byName['Caçador de Chefes'].unlockTime, 222);
  assert.equal(byName['Varredor Lunar'].achieved, true);
  assert.equal(byName['Final Secreto'].achieved, false);
  assert.equal(byName['Sem Dano'].achieved, false);
  assert.match(byName['Sem Dano'].iconGray, /eee555_gray\.jpg$/);
  // Formato do schemaCache atual do main (displayName/icongray) também casa.
  const cached = H.mergeSchemaWithLocal(
    schema.map(d => ({ displayName: d.name, description: d.description,
      icon: d.icon, icongray: d.iconGray, englishName: d.englishName })), local);
  assert.equal(cached.total, 6);
  assert.equal(cached.unlocked, 4);
});
test('sem schema: total null, nunca igual às desbloqueadas (13/13)', () => {
  const local13 = Array.from({ length: 13 }, (_, i) => ({
    apiName: `ACH_${i}`, achieved: true, unlockTime: 1000 + i }));
  const merged = H.mergeSchemaWithLocal([], local13);
  assert.equal(merged.unlocked, 13);
  assert.equal(merged.total, null);
  assert.equal(merged.totalKnown, false);
  assert.equal(merged.schemaFound, false);
  assert.equal(merged.list.length, 13);
  // summarize idem: só desbloqueadas (apiName puro) não é total.
  assert.deepEqual(H.summarizeAchievements(local13),
    { unlocked: 13, total: null, totalKnown: false });
  // Com bloqueadas enumeradas ou defs (nome+ícone), o total é da lista.
  assert.deepEqual(H.summarizeAchievements(
    [...local13, { apiName: 'ACH_LOCKED', achieved: false }]),
    { unlocked: 13, total: 14, totalKnown: true });
  assert.deepEqual(H.summarizeAchievements([
    { apiName: 'A', name: 'A', icon: 'https://x/a.jpg', achieved: true }]),
    { unlocked: 1, total: 1, totalKnown: true });
  assert.deepEqual(H.summarizeAchievements([]),
    { unlocked: 0, total: 0, totalKnown: false });
});
test('fetch injetável: tenta stats/ depois app/, cruza e dá total real', async () => {
  const seen = [];
  const fetchFn = async url => {
    seen.push(url);
    if (url.includes('/stats/') && url.includes('portuguese')) {
      return { ok: false, status: 503, text: 'indisponível' };
    }
    if (url.includes('/app/') && url.includes('portuguese')) {
      return { ok: true, status: 200, text: fx('steam-achievements-schema.html') };
    }
    return ''; // inglês indisponível: schema PT já basta
  };
  const local = [{ apiName: 'ACH_FIRST_BLOOD', name: 'Primeiro Sangue',
    achieved: true, unlockTime: 111 }];
  const res = await H.fetchLocalAchievementsWithSchema('1234560', local, fetchFn);
  assert.ok(seen[0].startsWith('https://steamcommunity.com/stats/1234560/achievements/'));
  assert.ok(seen.some(u => u.startsWith('https://steamcommunity.com/app/1234560/achievements')));
  assert.equal(res.schemaFound, true);
  assert.equal(res.total, 5);
  assert.equal(res.unlocked, 1);
  assert.equal(res.list.filter(a => !a.achieved).length, 4);
});
test('fetch injetável: Response-like, inglês p/ casar apiName, falha total', async () => {
  const enPage = fx('steam-achievements-schema.html')
    .replace('Caçador de Chefes', 'Boss Slayer');
  const fetchFn = async url => ({
    ok: true, status: 200,
    text: async () => (url.includes('english')
      ? enPage : fx('steam-achievements-schema.html')),
  });
  const schema = await H.fetchSteamAchievementSchema('1234560', fetchFn);
  assert.equal(schema.total, 5);
  assert.equal(schema.list[1].name, 'Caçador de Chefes'); // exibição PT
  assert.equal(schema.list[1].englishName, 'Boss Slayer'); // casamento EN
  const merged = H.mergeSchemaWithLocal(schema.list,
    [{ apiName: 'ACH_BOSS_SLAYER', achieved: true, unlockTime: 5 }]);
  assert.equal(merged.unlocked, 1);
  assert.equal(merged.total, 5);
  // Rede fora / sem appid: total null, sem lançar.
  const fail = await H.fetchLocalAchievementsWithSchema('1234560',
    [{ apiName: 'ACH_A', achieved: true }],
    async () => { throw new Error('offline'); });
  assert.equal(fail.total, null);
  assert.equal(fail.unlocked, 1);
  assert.match(fail.reason, /desbloqueadas locais/);
  const noId = await H.fetchLocalAchievementsWithSchema('', [], fetchFn);
  assert.equal(noId.total, null);
  assert.deepEqual(H.steamAchievementSchemaUrls('abc'), []);
});

// ---------- v0.5.3: schema global completo (cards sem arquivo local) ----------
test('schema global: ocultas não colapsam, % global, duplicata sai', () => {
  const schema = H.parseSteamAchievementSchemaPage(fx('steam-achievements-global.html'));
  // 5 linhas - 1 duplicata exata = 4, com as 2 ocultas separadas.
  assert.equal(schema.length, 4);
  assert.equal(schema[0].name, 'Primeiro Sangue');
  assert.equal(schema[0].globalPercent, 82.4);
  assert.equal(schema[0].hidden, false);
  const hidden = schema.filter(d => d.hidden);
  assert.equal(hidden.length, 2);
  assert.ok(hidden.every(d => d.description === '' && d.icon && d.iconGray));
  assert.match(hidden[0].icon, /^https:\/\//); // data-src protocol-relative
  assert.equal(schema[3].apiName, 'ACH_NO_DAMAGE');
  // Sem desbloqueada local nenhuma: cards todos bloqueados, total real.
  const merged = H.mergeSchemaWithLocal(schema, []);
  assert.equal(merged.total, 4);
  assert.equal(merged.unlocked, 0);
  assert.equal(merged.list.length, 4);
  assert.ok(merged.list.every(a => !a.achieved && a.iconGray));
  assert.equal(merged.list.filter(a => a.hidden).length, 2);
  assert.equal(merged.list[0].globalPercent, 82.4);
});
test('schema global por nome casado quando appid falta; match fraco não inventa', async () => {
  const seen = [];
  const fetchFn = async url => {
    seen.push(url);
    if (url.includes('storesearch')) {
      return { ok: true, status: 200, json: fxj('steam-storesearch-moonsweepers.json') };
    }
    return { ok: true, status: 200, text: fx('steam-achievements-global.html') };
  };
  const byName = await H.fetchGlobalAchievementSchema({ name: 'MoonSweepers' }, fetchFn);
  assert.equal(byName.appid, '1234560');
  assert.equal(byName.resolvedBy, 'name');
  assert.equal(byName.matchedName, 'Moon Sweepers');
  assert.equal(byName.schemaFound, true);
  assert.equal(byName.total, 4);
  assert.ok(seen.some(u => u.includes('/stats/1234560/achievements/')));
  // Cruzamento sem local: página do jogo ganha os cards bloqueados.
  const res = await H.fetchLocalAchievementsWithSchema(
    { name: 'MoonSweepers' }, [], fetchFn);
  assert.equal(res.list.length, 4);
  assert.equal(res.total, 4);
  assert.equal(res.unlocked, 0);
  // Nome sem match forte: nenhum schema de outro jogo.
  const weak = await H.fetchGlobalAchievementSchema({ name: 'Jogo Que Não Existe XYZ' },
    async url => url.includes('storesearch')
      ? { ok: true, status: 200, json: fxj('steam-storesearch-moonsweepers.json') }
      : { ok: true, status: 200, text: fx('steam-achievements-global.html') });
  assert.equal(weak.schemaFound, false);
  assert.equal(weak.appid, '');
  assert.match(weak.reason, /match forte/);
  assert.deepEqual(await H.resolveSteamAppIdByName('', fetchFn), null);
});
test('schema global: variante JSON embutido com ocultas', () => {
  const html = '<script>var rgAchievements = ['
    + '{"name":"ACH_A","displayName":"Primeira","description":"Faça algo",'
    + '"icon":"https://cdn/a.jpg","hidden":false,"percent":50.5},'
    + '{"name":"ACH_B","displayName":"Hidden achievement","hidden":true,'
    + '"icongray":"https://cdn/b_gray.jpg"}];</script>';
  const schema = H.parseSteamAchievementSchemaPage(html);
  assert.equal(schema.length, 2);
  assert.equal(schema[0].apiName, 'ACH_A');
  assert.equal(schema[0].globalPercent, 50.5);
  assert.equal(schema[1].hidden, true);
  assert.match(schema[1].icon, /b\.jpg$/);
});
