// Conquistas locais estilo Hydra: lê (só leitura) arquivos de emuladores
// Steam — Goldberg/GSE (JSON), CODEX/RUNE/EMPRESS/OnlineFix/SmartSteamEmu
// e similares (INI). Parsers tolerantes: formato varia por emulador/versão.
const fs = require('fs');
const path = require('path');
const { decodeHtmlEntities, stripHtmlTags, str, strTrim, asArray, nowMs, direntName, numericAppid, uniqueCI, extractBalancedJson, listDirSafe, winJoin, enc, jsonParse, floor, isFn, bool, fin, keys, values, entries, STEAM_COMMUNITY, steamSearchUrl, num, txt, isArr, jsonStr, isObj, isStr, compactList, pick, squashTrim, embeddedJson, achieveRows, grabText, GRAY_ICON } = require('./text');
const { cleanArtSearchName, bestOf } = require('./art');

const truthy = v => v === true || v === 1 || /^(1|true|yes)$/i.test(txt(v).trim());
function normEntry(apiName, achieved, unlockTime, extra = {}) {
  const out = { apiName: txt(apiName), achieved: bool(achieved),
    unlockTime: num(unlockTime) > 0 ? num(unlockTime) : null };
  // Metadados quando a fonte traz (Hydra DB / schema): nome, descrição, ícones.
  for (const f of ['name', 'description', 'icon', 'iconGray']) {
    if (extra[f]) out[f] = txt(extra[f]);
  }
  return out;
}
// Resumo honesto (v0.4.6, bug MoonSweepers 13/13): total NUNCA é
// inferido do nº de desbloqueadas. Só há total quando a própria lista
// enumera mais que as desbloqueadas (há bloqueadas) ou traz definições
// de schema (nome+ícone, ex.: defs do Hydra/Goldberg) — ou quando o
// chamador passa opts.total/opts.schemaTotal vindo de um schema real
// (mergeSchemaWithLocal/fetchLocalAchievementsWithSchema abaixo).
// Sem isso: total:null e a UI mostra só "X desbloqueadas".
// Lista vazia mantém total:0 (compatibilidade: nada a mostrar).
function summarizeAchievements(list, opts = {}) {
  const items = compactList((list || []));
  const unlocked = items.filter(a => a.achieved).length;
  const schemaTotal = num(opts.schemaTotal ?? opts.total);
  if (fin(schemaTotal) && schemaTotal > 0) {
    return { unlocked, total: schemaTotal, totalKnown: true };
  }
  if (!items.length) return { unlocked: 0, total: 0, totalKnown: false };
  const hasLocked = items.some(a => !a.achieved);
  const hasDefs = items.every(a => a.name && (a.icon || a.iconGray));
  if (hasLocked || hasDefs) {
    return { unlocked, total: items.length, totalKnown: true };
  }
  return { unlocked, total: null, totalKnown: false };
}
// Goldberg/GSE achievements.json: {ACH:{earned,earned_time}} ou lista.
function parseGoldbergJson(text) {
  let j; try { j = jsonParse(text); } catch { return []; }
  const src = isArr(j) ? j : (j.achievements || j);
  const fromObj = (apiName, v, extra) => {
    const t = v.earned_time || v.unlockTime || v.unlocktime || v.time;
    const flag = v.earned ?? v.achieved ?? v.unlocked;
    return normEntry(apiName, flag == null ? num(t) > 0 : truthy(flag), t, extra);
  };
  if (isArr(src)) {
    return src.filter(a => a && (a.name || a.apiName || a.id)).map(a =>
      fromObj(a.name || a.apiName || a.id, a,
        { name: a.displayName || a.title || '', description: a.description || '',
          icon: a.icon || '', iconGray: a.icongray || a.iconGray || '' }));
  }
  if (!isObj(src)) return [];
  return compactList(entries(src).map(([k, v]) => {
    // Formato enxuto de alguns emuladores: {ACH: true} / {ACH: 1}.
    if (typeof v === 'boolean' || isStr(v)) return normEntry(k, truthy(v), null);
    if (typeof v === 'number') return normEntry(k, v > 0, v > 1e9 ? v : null);
    return isObj(v) ? fromObj(k, v) : null;
  }));
}
// INI dos emuladores: seção por conquista ([ACH] Achieved=1) ou seção
// única ([SteamAchievements] ACH=1). Chaves variam (Unlocked/Earned...).
const GROUP_SECTIONS = /^(steamachievements|achievements|stats|steamstats|onlinefix|settings|general)$/i;
function parseAchievementsIni(text) {
  const out = new Map();
  let section = '';
  const put = (name, achieved, time) => {
    if (!name) return;
    const prev = out.get(name);
    out.set(name, normEntry(name, achieved || (prev && prev.achieved),
      time || (prev && prev.unlockTime)));
  };
  for (const raw of str(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#') || line.startsWith('//')) continue;
    const sec = line.match(/^\[(.+)\]$/);
    if (sec) { section = sec[1].trim(); continue; }
    const kv = line.match(/^([^=]+)=(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim(), val = kv[2].trim().replace(/^"|"$/g, '');
    if (section && !GROUP_SECTIONS.test(section)) {
      if (/^(achieved|unlocked|earned|isachieved|state)$/i.test(key)) put(section, truthy(val));
      else if (/^(unlocktime|unlockedat|earnedtime|time|date)$/i.test(key)) {
        const t = /^\d+$/.test(val) ? num(val) : floor(Date.parse(val) / 1000);
        put(section, out.get(section)?.achieved, t > 0 ? t : null);
      }
    } else if (/^[A-Za-z0-9_.\- ]+$/.test(key) && /^(0|1|true|false)$/i.test(val)
      && !/^(achieved|unlocked|earned)$/i.test(key)) {
      put(key, truthy(val));
    }
  }
  return [...out.values()];
}
function parseAchievementFile(filePath, text) {
  return /\.json$/i.test(filePath) ? parseGoldbergJson(text) : parseAchievementsIni(text);
}
function mergeAchievements(lists) {
  const out = new Map();
  for (const list of lists) for (const a of list || []) {
    const prev = out.get(a.apiName) || {};
    out.set(a.apiName, normEntry(a.apiName, a.achieved || prev.achieved,
      a.unlockTime || prev.unlockTime, { ...prev, ...a }));
  }
  return [...out.values()];
}
function diffUnlocked(prev, next) {
  const before = new Set((prev || []).filter(a => a.achieved).map(a => a.apiName));
  return (next || []).filter(a => a.achieved && !before.has(a.apiName));
}
// Emuladores INI conhecidos e onde cada um costuma gravar (varia por
// versão/grupo): Documentos Públicos\Steam\<EMU>, Documentos Públicos\<EMU>,
// APPDATA\<EMU>, Documentos\<EMU>, ProgramData[\Steam]\<EMU>, LOCALAPPDATA\<EMU>
// (OnlineFix em especial usa ProgramData\OnlineFix\<appid>).
const EMUS = 'CODEX|RUNE|EMPRESS|OnlineFix|SmartSteamEmu|ALI213|3DM|3DMGAME|CreamAPI|SKIDROW'.split('|');
const GOLDBERG_DIRS = 'Goldberg SteamEmu Saves|GSE Saves'.split('|');
function envDirs(env = {}) {
  return {
    roaming: env.APPDATA, local: env.LOCALAPPDATA,
    programData: env.ProgramData || env.PROGRAMDATA,
    publicDocs: env.PUBLIC ? winJoin(env.PUBLIC, 'Documents') : '',
    docs: env.USERPROFILE ? winJoin(env.USERPROFILE, 'Documents') : '',
  };
}
// Pastas-base (sem o appid) onde emuladores guardam conquistas por appid.
// add(...partes): junta caminho Windows só se todas as partes existem.
const pathAdder = list => (...parts) => {
  if (parts.every(Boolean)) list.push(winJoin(...parts));
};
function achievementBaseDirs(env = {}) {
  const { roaming, local, programData, publicDocs, docs } = envDirs(env);
  const bases = [];
  const add = pathAdder(bases);
  for (const base of [roaming, local]) for (const dir of GOLDBERG_DIRS) add(base, dir);
  for (const emu of EMUS) {
    for (const base of [[publicDocs, 'Steam'], [publicDocs], [roaming],
      [roaming, 'Steam'], [docs], [programData, 'Steam'], [programData],
      [local]]) add(...base, emu);
  }
  return uniqueCI(bases);
}
// Arquivos de conquista dentro da pasta de um appid (Windows é
// case-insensitive: Achievements.ini/Stats/stats caem no mesmo caminho).
const APPID_FILES = ['achievements.ini', 'achievements.json',
  'Stats/achievements.ini', 'Stats/achievements.json'];
// Pastas conhecidas dos emuladores (Windows). appid pode ser '' (só pasta do jogo).
function candidateFiles(env = {}, appid = '', installLocation = '') {
  const files = [];
  const add = pathAdder(files);
  if (appid) {
    for (const base of achievementBaseDirs(env)) {
      for (const rel of APPID_FILES) add(base, txt(appid), rel);
    }
  }
  if (installLocation) {
    for (const rel of ['achievements.ini', 'achievements.json',
      'steam_settings/achievements.json', 'steam_settings/achievements.ini',
      'steam_settings/stats/achievements.json', 'stats/achievements.ini',
      'stats/achievements.json', 'OnlineFix.ini', 'SmartSteamEmu.ini']) {
      add(installLocation, rel);
    }
  }
  return uniqueCI(files);
}
function fileExists(fsImpl, p) {
  try {
    if (isFn(fsImpl.existsSync)) return bool(fsImpl.existsSync(p));
    if (isFn(fsImpl.statSync)) return bool(fsImpl.statSync(p));
    if (isFn(fsImpl.accessSync)) { fsImpl.accessSync(p); return true; }
  } catch { return false; }
  return false;
}
// Descobre quais appids têm conquistas locais: varre as pastas-base dos
// emuladores (subpastas numéricas = appid) e devolve {appid: [arquivos
// existentes]}. Permite casar jogo de fora pelo appid achado na busca de
// nome e saber de antemão onde há conquista. Tolerante a pasta inexistente;
// limites p/ não varrer o disco inteiro se algo estranho estiver no caminho.
function discoverLocalAchievementAppIds(env = {}, fsImpl = fs) {
  const MAX_PER_BASE = 500, MAX_APPIDS = 1000;
  const out = {};
  for (const base of achievementBaseDirs(env)) {
    for (const entry of listDirSafe(fsImpl, base).slice(0, MAX_PER_BASE)) {
      const name = direntName(entry);
      if (!name || !/^\d+$/.test(txt(name))) continue;
      if (entry && isFn(entry.isDirectory) && !entry.isDirectory()) continue;
      const appid = txt(name);
      if (!out[appid] && keys(out).length >= MAX_APPIDS) continue;
      const dir = winJoin(base, appid);
      const found = APPID_FILES
        .map(rel => winJoin(dir, rel))
        .filter(f => fileExists(fsImpl, f));
      if (!found.length) continue;
      const prev = out[appid] || [];
      out[appid] = uniqueCI([...prev, ...found]);
    }
  }
  return out;
}
// Appid gravado na pasta do jogo (emulador): steam_appid.txt,
// steam_settings\steam_appid.txt, OnlineFix.ini (RealAppId),
// SmartSteamEmu.ini / cream_api.ini (AppId). Só leitura.
function detectAppIdInInstallDir(installLocation, fsImpl = fs) {
  if (!installLocation) return '';
  const read = rel => {
    try { return txt(fsImpl.readFileSync(winJoin(installLocation, rel), 'utf8')); }
    catch { return ''; }
  };
  for (const rel of ['steam_appid.txt', 'steam_settings/steam_appid.txt']) {
    const m = read(rel).match(/^\s*(\d{2,10})\s*$/m);
    if (m) return m[1];
  }
  for (const rel of ['OnlineFix.ini', 'SmartSteamEmu.ini', 'cream_api.ini',
    'steam_settings/configs.app.ini']) {
    const text = read(rel);
    const m = text.match(/^\s*(?:RealAppId|FakeAppId|AppId|appid)\s*=\s*"?(\d{2,10})"?/im);
    if (m) return m[1];
  }
  return '';
}

// ---------- Hydra Launcher: dados próprios (LevelDB) ----------
// O Hydra guarda conquistas no LevelDB dele em %APPDATA%\hydralauncher
// (versões antigas: %APPDATA%\hydra), chave
// "!gameAchievements!steam:<appid>" -> JSON {achievements:[defs],
// unlockedAchievements:[{name,unlockTime}], updatedAt}. Arquivos .log
// do LevelDB guardam o JSON legível; .ldb pode vir comprimido (snappy)
// e aí esta leitura best-effort simplesmente não acha — os arquivos dos
// emuladores continuam sendo a fonte principal. SOMENTE leitura, e só
// extraímos entradas gameAchievements (nada de token/auth do Hydra).
function hydraDataDirs(env = {}) {
  const dirs = [];
  const add = pathAdder(dirs);
  for (const base of [env.APPDATA, env.LOCALAPPDATA]) {
    add(base, 'hydralauncher');
  }
  return uniqueCI(dirs);
}
function hydraEntryToList(value) {
  if (!isObj(value)) return [];
  const defs = asArray(value.achievements);
  const unlocked = asArray(value.unlockedAchievements);
  const unlockedByName = new Map(unlocked
    .filter(u => u && (u.name || u.apiName))
    .map(u => [txt(u.name || u.apiName), u]));
  const out = new Map();
  for (const d of defs) {
    if (!d || !(d.name || d.apiName)) continue;
    const apiName = txt(d.name || d.apiName);
    const u = unlockedByName.get(apiName);
    out.set(apiName, normEntry(apiName, bool(u),
      u ? (u.unlockTime || u.unlock_time) : null,
      { name: d.displayName || d.title || '', description: d.description || '',
        icon: d.icon || d.iconUrl || '', iconGray: d.icongray || d.iconGray || '' }));
  }
  for (const [apiName, u] of unlockedByName) {
    if (!out.has(apiName)) {
      out.set(apiName, normEntry(apiName, true, u.unlockTime || u.unlock_time));
    }
  }
  return [...out.values()];
}
// Extrai {appid: lista} de um texto (log do LevelDB ou JSON exportado).
function parseHydraAchievementsText(text) {
  const s = str(text);
  const out = {};
  const keyRe = /gameAchievements[!:"'\s]*steam[:!](\d{2,10})/g;
  let m;
  while ((m = keyRe.exec(s))) {
    const appid = m[1];
    const brace = s.indexOf('{', m.index + m[0].length);
    if (brace < 0 || brace - m.index > 200) continue;
    const raw = extractBalancedJson(s, brace);
    if (!raw) continue;
    let value = null;
    try { value = jsonParse(raw); } catch { continue; }
    const list = hydraEntryToList(value);
    if (list.length) out[appid] = mergeAchievements([out[appid] || [], list]);
  }
  if (keys(out).length) return out;
  // JSON puro: {"steam:730": {...}} ou {"730": {...}}.
  try {
    const j = jsonParse(s);
    if (isObj(j) && !isArr(j)) {
      for (const [k, v] of entries(j)) {
        const id = (k.match(/(\d{2,10})$/) || [])[1];
        if (!id) continue;
        const list = hydraEntryToList(v);
        if (list.length) out[id] = list;
      }
    }
  } catch { /* não é JSON puro: normal p/ log binário */ }
  return out;
}
let hydraCache = { at: 0, key: '', data: null };
// Caminhada recursiva com teto de profundidade/entradas; skipDir
// poda pastas, onFile recebe (nome, caminho) de cada arquivo.
function walkFiles(fsImpl, roots, maxDepth, skipDir, onFile, stop) {
  const walk = (dir, depth) => {
    if (depth > maxDepth || (stop && stop())) return;
    for (const e of listDirSafe(fsImpl, dir).slice(0, 300)) {
      const name = direntName(e);
      if (!name) continue;
      const full = winJoin(dir, name);
      if (e && isFn(e.isDirectory) && e.isDirectory()) {
        if (!skipDir.test(name)) walk(full, depth + 1);
      } else onFile(name, full);
    }
  };
  for (const root of asArray(roots)) walk(root, 0);
}
// Varre os LevelDBs do Hydra (tetos de tamanho/arquivos) e devolve
// {byAppid: {appid: lista}, files: [...]}. Cache de 60s só com fs real.
function scanHydraAchievements(env = {}, fsImpl = fs, opts = {}) {
  const dirs = hydraDataDirs(env);
  const cacheKey = dirs.join('|').toLowerCase();
  const now = nowMs();
  if (!opts.force && fsImpl === fs && hydraCache.data
    && hydraCache.key === cacheKey && now - hydraCache.at < 60000) {
    return hydraCache.data;
  }
  const byAppid = {}, files = [];
  let budget = opts.maxTotalBytes || 64 * 1024 * 1024;
  walkFiles(fsImpl, dirs, 3,
    /^((code |gpu|shader)?cache|crashpad|blob_storage|service worker)$/i,
    (name, full) => {
      if (!/\.(log|ldb|sst|json)$/i.test(name)) return;
      let size = 0;
      try { size = num(fsImpl.statSync(full).size) || 0; } catch { return; }
      if (size <= 0 || size > 32 * 1024 * 1024 || size > budget) return;
      budget -= size;
      let text = '';
      try { text = txt(fsImpl.readFileSync(full, 'latin1')); } catch { return; }
      if (!text.includes('gameAchievements')) return;
      const parsed = parseHydraAchievementsText(text);
      const ids = keys(parsed);
      if (!ids.length) return;
      files.push(full);
      for (const id of ids) {
        byAppid[id] = mergeAchievements([byAppid[id] || [], parsed[id]]);
      }
    }, () => budget <= 0);
  const data = { byAppid, files };
  if (fsImpl === fs) hydraCache = { at: now, key: cacheKey, data };
  return data;
}
function readHydraAchievements(env, appid, fsImpl = fs, opts = {}) {
  const id = strTrim(appid);
  if (!/^\d+$/.test(id)) {
    return { list: [], files: [], found: false,
      reason: 'Sem appid p/ o Hydra.' };
  }
  const { byAppid, files } = opts.data || scanHydraAchievements(env, fsImpl, opts);
  const list = byAppid[id] || [];
  return { list, files: list.length ? files : [], found: list.length > 0,
    reason: list.length ? ''
      : 'Hydra sem conquistas deste jogo.' };
}
function installDirAchievementFiles(installLocation, fsImpl = fs) {
  if (!installLocation) return [];
  const out = [];
  walkFiles(fsImpl, installLocation, 2,
    /^(saved|saves|logs?|cache|content|engine|binaries)$/i,
    (name, full) => {
      if (/^achievements?\.(ini|json)$/i.test(name)) out.push(full);
    }, () => out.length > 40);
  return out;
}
// Lê emuladores + pasta do jogo + Hydra DB; devolve lista mesclada,
// arquivos, fontes e — sem fonte — o motivo p/ a UI explicar.
function readLocalAchievements(env, appid, installLocation, fsImpl = fs, opts = {}) {
  const detectedAppid = numericAppid(appid) || detectAppIdInInstallDir(installLocation, fsImpl);
  const lists = [], found = [], sources = [];
  const emuFiles = candidateFiles(env, detectedAppid, installLocation);
  const extraFiles = installDirAchievementFiles(installLocation, fsImpl)
    .filter(f => !emuFiles.some(x => x.toLowerCase() === f.toLowerCase()));
  for (const file of [...emuFiles, ...extraFiles]) {
    try {
      const text = fsImpl.readFileSync(file, 'utf8');
      const list = parseAchievementFile(file, text);
      if (list.length) { lists.push(list); found.push(file); }
    } catch { /* não existe: normal */ }
  }
  if (found.length) sources.push({ kind: 'emulator', files: [...found] });
  let hydraReason = '';
  if (opts.includeHydra !== false && detectedAppid) {
    const hydra = readHydraAchievements(env, detectedAppid, fsImpl,
      { ...opts, data: opts.hydraData || opts.data });
    if (hydra.list.length) {
      lists.push(hydra.list);
      found.push(...hydra.files);
      sources.push({ kind: 'hydra', files: hydra.files });
    } else hydraReason = hydra.reason;
  }
  const list = mergeAchievements(lists);
  let reason = '';
  if (!list.length) {
    reason = 'Sem arquivo nos emuladores/Hydra. '
      + (detectedAppid ? '' : 'Appid não identificado. ');
    if (hydraReason) reason += ` (${hydraReason})`;
  }
  return { list, files: found, sources, appid: detectedAppid, reason,
    summary: summarizeAchievements(list) };
}
// ---------- Schema completo sem chave (v0.4.6) ----------
// Página pública de conquistas do jogo (sem login/chave):
//   https://steamcommunity.com/stats/<appid>/achievements/
//   https://steamcommunity.com/app/<appid>/achievements
// Traz TODAS as conquistas (bloqueadas inclusive): nome, descrição e
// ícone colorido/cinza. É a fonte do total real p/ jogo fora de loja;
// o arquivo local do emulador/Hydra só diz quais foram desbloqueadas.
// Parser puro + fetch injetável (fetchFn) p/ testar sem rede e p/ o
// main plugar o fetch dele (fetchJson/httpFetch/sessão).
// Nome comparável entre apiName do emulador (ACH_FIRST_BLOOD), nome
// exibido em inglês ("First Blood") e nome localizado: sem acento,
// CamelCase separado, sem prefixo ACH_/achievement_.
function normalizeAchievementName(s) {
  return squashTrim(str(s)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(ach|achievement)\s+/, ''));

}
function iconKey(url) {
  const base = str(url).split(/[?#]/)[0].split('/').pop() || '';
  return base.toLowerCase().replace(/_gray(\.[a-z0-9]+)$/i, '$1');
}
function iconPair(src) {
  const url = decodeHtmlEntities(strTrim(src));
  if (!url) return { icon: '', iconGray: '' };
  const gray = GRAY_ICON.test(url);
  return {
    icon: gray ? url.replace(GRAY_ICON, '$1$2') : url,
    iconGray: gray ? url
      : url.replace(/(\.[a-z0-9]+)(\?.*)?$/i, '_gray$1$2'),
  };
}
// Parse puro da página pública (global ou pessoal). Devolve defs
// [{apiName, name, description, icon, iconGray, hidden, globalPercent,
//   achieved, unlockTime}] — TODAS, bloqueadas e ocultas inclusive.
// Oculta genérica ("Hidden achievement"/"Conquista oculta") NÃO colapsa
// com as outras ocultas: dedupe é por nome+ícone, e oculta é única por
// linha (antes o dedupe por nome apagava ocultas e encolhia o total).
// Login/privada/erro (sem linhas) devolve [] — nunca inventa total.
const HIDDEN_NAME = /^(hidden achievement|conquista oculta|oculta|hidden)$/i;
function parseSteamAchievementSchemaPage(html) {
  const text = str(html);
  const out = [], seen = new Set();
  let i = -1;
  for (const { tag, chunk } of achieveRows(text, '|achievementRow')) {
    i += 1;
    const holder = (chunk.match(/achieveTxtHolder[\s\S]*$/i) || [chunk])[0];
    const name = grabText(holder, /<h3[^>]*>([\s\S]*?)<\/h3>/i)
      || grabText(chunk, /<h3[^>]*>([\s\S]*?)<\/h3>/i);
    if (!name) continue;
    const img = chunk.match(/<img[^>]*\b(?:src|data-src)\s*=\s*["']([^"']+)["']/i);
    const src = img ? decodeHtmlEntities(img[1]).replace(/^\/\//, 'https://') : '';
    const { icon, iconGray } = iconPair(src);
    const hidden = HIDDEN_NAME.test(name)
      || /\bhidden/i.test(tag) || /hiddenAchievement/i.test(chunk);
    const key = hidden ? `h:${i}:${iconKey(icon || iconGray)}`
      : `${normalizeAchievementName(name)}:${iconKey(icon || iconGray)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pct = grabText(chunk, /achievePercent[^>]*>([\s\S]*?)<\/div>/i)
      .match(/(\d+(?:[.,]\d+)?)\s*%/);
    const api = chunk.match(/data-(?:api-?name|achievement(?:-?name|-?id)?)\s*=\s*["']([^"']+)["']/i);
    out.push({ apiName: api ? decodeHtmlEntities(api[1]) : '', name,
      description: hidden && HIDDEN_NAME.test(name) ? ''
        : grabText(holder, /<h5[^>]*>([\s\S]*?)<\/h5>/i),
      icon, iconGray, hidden,
      globalPercent: pct ? num(pct[1].replace(',', '.')) : null,
      achieved: /achieveUnlockTime/i.test(chunk), unlockTime: null });
  }
  if (out.length) return out;
  // Variante com JSON embutido (rgAchievements e afins).
  const list = embeddedJson(text,
    /(?:rgAchievements|g_rgAchievements|achievementsData)\s*=\s*\[/);
  if (!isArr(list)) return out;
  return list.filter(a => a && (a.displayName || a.name || a.title)).map(a => {
    const { icon, iconGray } = iconPair(str(a.icon || a.iconUrl || a.icongray || a.iconGray));
    const name = txt(a.displayName || a.title || a.name);
    const pct = num(a.globalPercent ?? a.percent ?? a.percentage);
    return { apiName: str(a.apiName || (a.displayName ? a.name : '')),
      name, description: str(a.description || a.desc), icon, iconGray,
      hidden: bool(a.hidden) || HIDDEN_NAME.test(name),
      globalPercent: fin(pct) ? pct : null,
      achieved: bool(a.achieved ?? a.unlocked ?? a.earned),
      unlockTime: num(a.unlockTime || a.unlock_time) > 0
        ? num(a.unlockTime || a.unlock_time) : null };
  });
}
function steamAchievementSchemaUrls(appid, opts = {}) {
  const id = strTrim(appid);
  if (!/^\d+$/.test(id)) return [];
  const lang = opts.language === undefined ? 'portuguese' : opts.language;
  const q = lang ? `?l=${enc(lang)}` : '';
  return [
    `${STEAM_COMMUNITY}/stats/${id}/achievements/${q}`,
    `${STEAM_COMMUNITY}/app/${id}/achievements${q}`,
  ];
}
// Cruza schema (defs) com desbloqueadas locais. Casamento, nesta ordem
// de força: apiName, nome exibido local, nome em inglês do schema
// (englishName, quando fetch buscou os dois idiomas) e arquivo do
// ícone (hash igual nos dois lados). Regra dura: sem schema
// (lista vazia) total é null — nunca o nº de desbloqueadas.
// Com schema: total = nº de defs + desbloqueadas locais sem par
// (não some desbloqueio; par não achado pode ser tradução diferente).
// Retorno compatível com o formato atual da UI/main:
// {list:[{apiName,name,description,achieved,unlockTime,icon,iconGray}],
//  unlocked, total, totalKnown, schemaFound, summary:{unlocked,total,totalKnown}}
function mergeSchemaWithLocal(schemaList, localList) {
  const schema = (schemaList || [])
    .filter(d => d && (d.name || d.displayName || d.title || d.apiName))
    .map(d => ({ ...d, name: d.name || d.displayName || d.title || '',
      iconGray: d.iconGray || d.icongray || '' }));
  const local = compactList((localList || []));
  const unlockedLocal = local.filter(a => a.achieved).length;
  const localItem = a => ({
    apiName: a.apiName || '', name: a.name || str(a.apiName).replace(/_/g, ' '),
    ...pick(a, 'description icon'), achieved: bool(a.achieved),
    unlockTime: a.unlockTime || null,
    iconGray: a.iconGray || a.icongray || '',
    hidden: bool(a.hidden),
    globalPercent: fin(num(a.globalPercent)) && a.globalPercent != null
      ? num(a.globalPercent) : null,
  });
  if (!schema.length) {
    const list = local.map(localItem);
    return { list, unlocked: unlockedLocal, total: null, totalKnown: false,
      schemaFound: false,
      summary: { unlocked: unlockedLocal, total: null, totalKnown: false } };
  }
  const byKey = new Map();
  const addKey = (key, idx) => { if (key && !byKey.has(key)) byKey.set(key, idx); };
  schema.forEach((d, idx) => {
    addKey(`n:${normalizeAchievementName(d.apiName)}`, idx);
    addKey(`n:${normalizeAchievementName(d.name)}`, idx);
    addKey(`n:${normalizeAchievementName(d.englishName)}`, idx);
    addKey(`i:${iconKey(d.icon || d.iconGray)}`, idx);
  });
  const matched = new Map(); // idx do schema -> entrada local
  const unmatched = [];
  for (const a of local) {
    const matchKeys = [
      `n:${normalizeAchievementName(a.apiName)}`,
      `n:${normalizeAchievementName(a.name)}`,
      `i:${iconKey(a.icon || a.iconGray || a.icongray)}`,
    ].filter(k => k.length > 2);
    let idx = matchKeys.map(k => byKey.get(k)).find(v => v !== undefined);
    if (idx !== undefined && matched.has(idx)) {
      // Segundo local p/ a mesma def: fica o desbloqueado/mais completo.
      const prev = matched.get(idx);
      if (a.achieved && !prev.achieved) matched.set(idx, a);
      continue;
    }
    if (idx === undefined) { unmatched.push(a); continue; }
    matched.set(idx, a);
  }
  const list = schema.map((d, idx) => {
    const a = matched.get(idx);
    const pair = iconPair(d.icon || d.iconGray || (a && (a.icon || a.iconGray)) || '');
    return {
      apiName: (a && a.apiName) || d.apiName || '',
      name: d.name || (a && a.name) || str(d.apiName).replace(/_/g, ' '),
      description: d.description || (a && a.description) || '',
      achieved: bool(a && a.achieved),
      unlockTime: a ? (a.unlockTime || null) : null,
      icon: d.icon || (a && a.icon) || pair.icon,
      iconGray: d.iconGray || d.icongray || (a && (a.iconGray || a.icongray)) || pair.iconGray,
      hidden: bool(d.hidden || (a && a.hidden)),
      globalPercent: d.globalPercent ?? (a ? a.globalPercent ?? null : null),
      englishName: d.englishName || '',
    };
  });
  for (const a of unmatched) list.push(localItem(a));
  const unlocked = list.filter(a => a.achieved).length;
  const total = schema.length + unmatched.length;
  return { list, unlocked, total, totalKnown: true, schemaFound: true,
    summary: { unlocked, total, totalKnown: true } };
}
// Normaliza a resposta do fetchFn injetável: string, {ok,status,text}
// (fetchJson do main), Response ({ok,text()}) ou {data/body/html}.
async function fetchFnText(fetchFn, url) {
  const res = await fetchFn(url);
  if (isStr(res)) return { ok: true, status: 200, text: res };
  if (!isObj(res)) return { ok: false, status: 0, text: '' };
  let text = '';
  if (isFn(res.text)) text = await res.text();
  else text = res.text || res.data || res.body || res.html
    || (res.json ? jsonStr(res.json) : '');
  const status = num(res.status || (res.ok === false ? 0 : 200));
  return { ok: res.ok !== false && status < 400, status, text: str(text) };
}
// Busca o schema público (sem chave). Tenta stats/ e depois app/;
// busca também em inglês (opts.alsoEnglish, padrão true quando o
// idioma principal não é inglês) só p/ casar apiName do emulador,
// guardando englishName em cada def (casamento por ícone/posição).
// Nunca lança: falha de rede/login devolve schemaFound:false, list:[].
async function fetchSteamAchievementSchema(appid, fetchFn, opts = {}) {
  const id = strTrim(appid);
  const empty = { appid: id, list: [], total: null, totalKnown: false,
    schemaFound: false, sourceUrl: '', urlsTried: [] };
  if (!/^\d+$/.test(id) || !isFn(fetchFn)) return empty;
  const urlsTried = [];
  const tryUrls = async language => {
    for (const url of steamAchievementSchemaUrls(id, { language })) {
      urlsTried.push(url);
      try {
        const { ok, text } = await fetchFnText(fetchFn, url);
        if (!ok || !text) continue;
        const list = parseSteamAchievementSchemaPage(text);
        if (list.length) return { list, sourceUrl: url };
      } catch { /* próxima URL */ }
    }
    return null;
  };
  const language = opts.language === undefined ? 'portuguese' : opts.language;
  let main = await tryUrls(language);
  let english = null;
  if (opts.alsoEnglish !== false && language !== 'english') {
    english = await tryUrls('english');
  }
  if (!main && english) { main = english; english = null; }
  if (!main) return { ...empty, urlsTried };
  let list = main.list;
  if (english && english.list.length) {
    const enByIcon = new Map(english.list
      .map(d => [iconKey(d.icon || d.iconGray), d.name]).filter(([k]) => k));
    list = list.map((d, i) => ({
      ...d,
      englishName: enByIcon.get(iconKey(d.icon || d.iconGray))
        || (english.list.length === list.length ? english.list[i].name : ''),
    }));
  }
  return { appid: id, list, total: list.length, totalKnown: true,
    schemaFound: true, sourceUrl: main.sourceUrl, urlsTried };
}
// Appid pelo nome (storesearch pública, mesma régua da arte: score
// >= NAME_MATCH_MIN). Sem match forte devolve null — schema do jogo
// errado é pior que nenhum schema.
async function resolveSteamAppIdByName(name, fetchFn) {
  const query = cleanArtSearchName(name);
  if (!query || !isFn(fetchFn)) return null;
  try {
    const { ok, text } = await fetchFnText(fetchFn, steamSearchUrl(query));
    if (!ok || !text) return null;
    const items = asArray(jsonParse(text).items);
    return bestOf(items, name,
      it => it && /^\d+$/.test(str(it.id)) && it.name
        && (!it.type || it.type === 'app') ? it.name : '',
      (it, score) => ({ appid: txt(it.id), name: txt(it.name), score }));
  } catch { return null; }
}
// Schema global COMPLETO (todas as defs, bloqueadas/ocultas) por appid
// ou, sem appid, pelo nome casado na storesearch. É a fonte dos cards
// mesmo sem arquivo local e sem login na Community: quem chama NÃO deve
// condicionar isto a existir desbloqueada local/resumo da conta.
// game: appid string ou {appid?, name?}. Nunca lança.
async function fetchGlobalAchievementSchema(game, fetchFn, opts = {}) {
  const input = isObj(game) ? game : { appid: game };
  let appid = numericAppid(input.appid || opts.appid);
  let matchedName = '', resolvedBy = appid ? 'appid' : null;
  if (!appid && (input.name || opts.name)) {
    const hit = await resolveSteamAppIdByName(input.name || opts.name, fetchFn);
    if (hit) { appid = hit.appid; matchedName = hit.name; resolvedBy = 'name'; }
  }
  if (!appid) {
    return { appid: '', list: [], total: null, totalKnown: false,
      schemaFound: false, sourceUrl: '', urlsTried: [], matchedName,
      resolvedBy, reason: 'Sem appid/match forte.' };
  }
  const schema = await fetchSteamAchievementSchema(appid, fetchFn, opts);
  return { ...schema, matchedName, resolvedBy,
    reason: schema.schemaFound ? ''
      : 'Steam sem lista global.' };
}
// Atalho p/ o main: schema global + cruzamento com as locais num passo.
// Sem arquivo local (localList vazio) os cards vêm todos bloqueados do
// schema — não é erro. game: appid ou {appid?, name?}; opts.schema
// (cache) pula o fetch; opts.name resolve appid quando ele falta.
async function fetchLocalAchievementsWithSchema(game, localList, fetchFn, opts = {}) {
  const local = localList || [];
  const input = isObj(game) ? game : { appid: game };
  let schema = isArr(opts.schema) ? opts.schema : null;
  let schemaMeta = null;
  if (!schema) {
    schemaMeta = await fetchGlobalAchievementSchema(
      { appid: input.appid, name: input.name || opts.name }, fetchFn, opts);
    schema = schemaMeta.list;
  }
  const merged = mergeSchemaWithLocal(schema, local);
  return { ...merged,
    appid: schemaMeta ? schemaMeta.appid : str(input.appid),
    matchedName: schemaMeta ? schemaMeta.matchedName : '',
    resolvedBy: schemaMeta ? schemaMeta.resolvedBy : null,
    source: merged.schemaFound ? 'steam-schema+local' : 'local',
    sourceUrl: schemaMeta ? schemaMeta.sourceUrl : '',
    localSummary: summarizeAchievements(local),
    reason: merged.schemaFound ? ''
      : (schemaMeta && !schemaMeta.appid && schemaMeta.reason)
        || 'Só desbloqueadas locais.' };
}
module.exports = {
  parseGoldbergJson, parseAchievementsIni, parseAchievementFile,
  mergeAchievements, diffUnlocked, candidateFiles, readLocalAchievements,
  achievementBaseDirs, discoverLocalAchievementAppIds,
  summarizeAchievements, detectAppIdInInstallDir,
  hydraDataDirs, parseHydraAchievementsText, scanHydraAchievements,
  readHydraAchievements,
  installDirAchievementFiles,
  normalizeAchievementName, parseSteamAchievementSchemaPage,
  steamAchievementSchemaUrls, mergeSchemaWithLocal,
  fetchSteamAchievementSchema, fetchLocalAchievementsWithSchema,
  resolveSteamAppIdByName, fetchGlobalAchievementSchema,
};
