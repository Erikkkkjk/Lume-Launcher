// Conquistas locais estilo Hydra: lê (só leitura) arquivos de emuladores
// Steam — Goldberg/GSE (JSON), CODEX/RUNE/EMPRESS/OnlineFix/SmartSteamEmu
// e similares (INI). Parsers tolerantes: formato varia por emulador/versão.
const fs = require('fs');
const path = require('path');

const truthy = v => v === true || v === 1 || /^(1|true|yes)$/i.test(String(v).trim());
function normEntry(apiName, achieved, unlockTime, extra = {}) {
  const out = { apiName: String(apiName), achieved: Boolean(achieved),
    unlockTime: Number(unlockTime) > 0 ? Number(unlockTime) : null };
  // Metadados quando a fonte traz (Hydra DB / schema): nome, descrição, ícones.
  for (const f of ['name', 'description', 'icon', 'iconGray']) {
    if (extra[f]) out[f] = String(extra[f]);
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
  const items = (list || []).filter(Boolean);
  const unlocked = items.filter(a => a.achieved).length;
  const schemaTotal = Number(opts.schemaTotal ?? opts.total);
  if (Number.isFinite(schemaTotal) && schemaTotal > 0) {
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
  let j; try { j = JSON.parse(text); } catch { return []; }
  const src = Array.isArray(j) ? j : (j.achievements || j);
  if (Array.isArray(src)) {
    return src.filter(a => a && (a.name || a.apiName || a.id)).map(a => {
      const t = a.earned_time || a.unlockTime || a.unlocktime;
      const flag = a.earned ?? a.achieved ?? a.unlocked;
      return normEntry(a.name || a.apiName || a.id,
        flag == null ? Number(t) > 0 : truthy(flag), t,
        { name: a.displayName || a.title || '', description: a.description || '',
          icon: a.icon || '', iconGray: a.icongray || a.iconGray || '' });
    });
  }
  if (!src || typeof src !== 'object') return [];
  return Object.entries(src).map(([k, v]) => {
    // Formato enxuto de alguns emuladores: {ACH: true} / {ACH: 1}.
    if (typeof v === 'boolean' || typeof v === 'string') return normEntry(k, truthy(v), null);
    if (typeof v === 'number') return normEntry(k, v > 0, v > 1e9 ? v : null);
    if (!v || typeof v !== 'object') return null;
    const t = v.earned_time || v.unlockTime || v.unlocktime || v.time;
    const flag = v.earned ?? v.achieved ?? v.unlocked;
    return normEntry(k, flag == null ? Number(t) > 0 : truthy(flag), t);
  }).filter(Boolean);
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
  for (const raw of String(text || '').split(/\r?\n/)) {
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
        const t = /^\d+$/.test(val) ? Number(val) : Math.floor(Date.parse(val) / 1000);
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
const EMUS = ['CODEX', 'RUNE', 'EMPRESS', 'OnlineFix', 'SmartSteamEmu',
  'ALI213', '3DM', '3DMGAME', 'CreamAPI', 'SKIDROW', 'FLT', 'Razor1911', 'HOODLUM'];
const GOLDBERG_DIRS = ['Goldberg SteamEmu Saves', 'GSE Saves'];
function envDirs(env = {}) {
  return {
    roaming: env.APPDATA, local: env.LOCALAPPDATA,
    programData: env.ProgramData || env.PROGRAMDATA,
    publicDocs: env.PUBLIC ? path.win32.join(env.PUBLIC, 'Documents') : '',
    docs: env.USERPROFILE ? path.win32.join(env.USERPROFILE, 'Documents') : '',
  };
}
// Pastas-base (sem o appid) onde emuladores guardam conquistas por appid.
function achievementBaseDirs(env = {}) {
  const { roaming, local, programData, publicDocs, docs } = envDirs(env);
  const bases = [];
  const add = (...parts) => { if (parts.every(Boolean)) bases.push(path.win32.join(...parts)); };
  for (const base of [roaming, local]) for (const dir of GOLDBERG_DIRS) add(base, dir);
  for (const emu of EMUS) {
    add(publicDocs, 'Steam', emu);
    add(publicDocs, emu);
    add(roaming, emu);
    add(roaming, 'Steam', emu);
    add(docs, emu);
    add(programData, 'Steam', emu);
    add(programData, emu);
    add(local, emu);
  }
  return [...new Set(bases.map(b => b.toLowerCase()))].map(lower =>
    bases.find(b => b.toLowerCase() === lower));
}
// Arquivos de conquista dentro da pasta de um appid (Windows é
// case-insensitive: Achievements.ini/Stats/stats caem no mesmo caminho).
const APPID_FILES = [['achievements.ini'], ['achievements.json'],
  ['Stats', 'achievements.ini'], ['Stats', 'achievements.json']];
// Pastas conhecidas dos emuladores (Windows). appid pode ser '' (só pasta do jogo).
function candidateFiles(env = {}, appid = '', installLocation = '') {
  const files = [];
  const add = (...parts) => { if (parts.every(Boolean)) files.push(path.win32.join(...parts)); };
  if (appid) {
    for (const base of achievementBaseDirs(env)) {
      for (const rel of APPID_FILES) add(base, String(appid), ...rel);
    }
  }
  if (installLocation) {
    add(installLocation, 'achievements.ini');
    add(installLocation, 'achievements.json');
    add(installLocation, 'steam_settings', 'achievements.json');
    add(installLocation, 'steam_settings', 'achievements.ini');
    add(installLocation, 'steam_settings', 'stats', 'achievements.json');
    add(installLocation, 'stats', 'achievements.ini');
    add(installLocation, 'stats', 'achievements.json');
    add(installLocation, 'OnlineFix.ini');
    add(installLocation, 'SmartSteamEmu.ini');
  }
  return [...new Set(files.map(f => f.toLowerCase()))].map(lower =>
    files.find(f => f.toLowerCase() === lower));
}
function fileExists(fsImpl, p) {
  try {
    if (typeof fsImpl.existsSync === 'function') return Boolean(fsImpl.existsSync(p));
    if (typeof fsImpl.statSync === 'function') return Boolean(fsImpl.statSync(p));
    if (typeof fsImpl.accessSync === 'function') { fsImpl.accessSync(p); return true; }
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
    let entries;
    try { entries = fsImpl.readdirSync(base, { withFileTypes: true }); } catch { continue; }
    if (!Array.isArray(entries)) continue;
    for (const entry of entries.slice(0, MAX_PER_BASE)) {
      const name = typeof entry === 'string' ? entry : entry && entry.name;
      if (!name || !/^\d+$/.test(String(name))) continue;
      if (entry && typeof entry.isDirectory === 'function' && !entry.isDirectory()) continue;
      const appid = String(name);
      if (!out[appid] && Object.keys(out).length >= MAX_APPIDS) continue;
      const dir = path.win32.join(base, appid);
      const found = APPID_FILES
        .map(rel => path.win32.join(dir, ...rel))
        .filter(f => fileExists(fsImpl, f));
      if (!found.length) continue;
      const prev = out[appid] || [];
      out[appid] = [...new Set([...prev, ...found].map(f => f.toLowerCase()))]
        .map(lower => [...prev, ...found].find(f => f.toLowerCase() === lower));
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
    try { return String(fsImpl.readFileSync(path.win32.join(installLocation, ...rel), 'utf8')); }
    catch { return ''; }
  };
  for (const rel of [['steam_appid.txt'], ['steam_settings', 'steam_appid.txt']]) {
    const m = read(rel).match(/^\s*(\d{2,10})\s*$/m);
    if (m) return m[1];
  }
  for (const rel of [['OnlineFix.ini'], ['SmartSteamEmu.ini'], ['cream_api.ini'],
    ['steam_settings', 'configs.app.ini']]) {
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
  const add = (...parts) => { if (parts.every(Boolean)) dirs.push(path.win32.join(...parts)); };
  for (const base of [env.APPDATA, env.LOCALAPPDATA]) {
    for (const name of ['hydralauncher', 'hydra', 'Hydra']) add(base, name);
  }
  return [...new Set(dirs.map(d => d.toLowerCase()))]
    .map(lower => dirs.find(d => d.toLowerCase() === lower));
}
function extractJsonObject(text, start) {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') { depth--; if (depth === 0) return text.slice(start, i + 1); }
  }
  return '';
}
function hydraEntryToList(value) {
  if (!value || typeof value !== 'object') return [];
  const defs = Array.isArray(value.achievements) ? value.achievements : [];
  const unlocked = Array.isArray(value.unlockedAchievements)
    ? value.unlockedAchievements : [];
  const unlockedByName = new Map(unlocked
    .filter(u => u && (u.name || u.apiName))
    .map(u => [String(u.name || u.apiName), u]));
  const out = new Map();
  for (const d of defs) {
    if (!d || !(d.name || d.apiName)) continue;
    const apiName = String(d.name || d.apiName);
    const u = unlockedByName.get(apiName);
    out.set(apiName, normEntry(apiName, Boolean(u),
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
  const s = String(text || '');
  const out = {};
  const keyRe = /gameAchievements[!:"'\s]*steam[:!](\d{2,10})/g;
  let m;
  while ((m = keyRe.exec(s))) {
    const appid = m[1];
    const brace = s.indexOf('{', m.index + m[0].length);
    if (brace < 0 || brace - m.index > 200) continue;
    const raw = extractJsonObject(s, brace);
    if (!raw) continue;
    let value = null;
    try { value = JSON.parse(raw); } catch { continue; }
    const list = hydraEntryToList(value);
    if (list.length) out[appid] = mergeAchievements([out[appid] || [], list]);
  }
  if (Object.keys(out).length) return out;
  // JSON puro: {"steam:730": {...}} ou {"730": {...}}.
  try {
    const j = JSON.parse(s);
    if (j && typeof j === 'object' && !Array.isArray(j)) {
      for (const [k, v] of Object.entries(j)) {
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
// Varre os LevelDBs do Hydra (tetos de tamanho/arquivos) e devolve
// {byAppid: {appid: lista}, files: [...]}. Cache de 60s só com fs real.
function scanHydraAchievements(env = {}, fsImpl = fs, opts = {}) {
  const dirs = hydraDataDirs(env);
  const cacheKey = dirs.join('|').toLowerCase();
  const now = Date.now();
  if (!opts.force && fsImpl === fs && hydraCache.data
    && hydraCache.key === cacheKey && now - hydraCache.at < 60000) {
    return hydraCache.data;
  }
  const byAppid = {}, files = [];
  let budget = opts.maxTotalBytes || 64 * 1024 * 1024;
  const visit = (dir, depth) => {
    if (depth > 3 || budget <= 0) return;
    let entries = [];
    try { entries = fsImpl.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of (entries || []).slice(0, 300)) {
      const name = typeof e === 'string' ? e : e.name;
      if (!name) continue;
      const full = path.win32.join(dir, name);
      const isDir = e && typeof e.isDirectory === 'function' && e.isDirectory();
      if (isDir) {
        if (/^(cache|code cache|gpucache|shadercache|crashpad|blob_storage|service worker)$/i.test(name)) continue;
        visit(full, depth + 1);
        continue;
      }
      if (!/\.(log|ldb|sst|json)$/i.test(name)) continue;
      let size = 0;
      try { size = Number(fsImpl.statSync(full).size) || 0; } catch { continue; }
      if (size <= 0 || size > 32 * 1024 * 1024 || size > budget) continue;
      budget -= size;
      let text = '';
      try { text = String(fsImpl.readFileSync(full, 'latin1')); } catch { continue; }
      if (!text.includes('gameAchievements')) continue;
      const parsed = parseHydraAchievementsText(text);
      const ids = Object.keys(parsed);
      if (!ids.length) continue;
      files.push(full);
      for (const id of ids) {
        byAppid[id] = mergeAchievements([byAppid[id] || [], parsed[id]]);
      }
    }
  };
  for (const dir of dirs) visit(dir, 0);
  const data = { byAppid, files };
  if (fsImpl === fs) hydraCache = { at: now, key: cacheKey, data };
  return data;
}
function readHydraAchievements(env, appid, fsImpl = fs, opts = {}) {
  const id = String(appid || '').trim();
  if (!/^\d+$/.test(id)) {
    return { list: [], files: [], found: false,
      reason: 'Sem appid identificado, não dá para casar com os dados do Hydra.' };
  }
  const { byAppid, files } = opts.data || scanHydraAchievements(env, fsImpl, opts);
  const list = byAppid[id] || [];
  return { list, files: list.length ? files : [], found: list.length > 0,
    reason: list.length ? ''
      : 'O Hydra não tem conquistas guardadas para este jogo no AppData dele (ou o banco dele está comprimido).' };
}
function discoverHydraAchievementAppIds(env = {}, fsImpl = fs, opts = {}) {
  const { byAppid, files } = scanHydraAchievements(env, fsImpl, opts);
  const out = {};
  for (const id of Object.keys(byAppid)) out[id] = files;
  return out;
}
// Arquivos de conquista dentro da pasta do jogo (raso, até 2 níveis):
// pega layouts que a lista fixa de candidateFiles não prevê.
function installDirAchievementFiles(installLocation, fsImpl = fs) {
  if (!installLocation) return [];
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 2 || out.length > 40) return;
    let entries = [];
    try { entries = fsImpl.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of (entries || []).slice(0, 300)) {
      const name = typeof e === 'string' ? e : e.name;
      if (!name) continue;
      const full = path.win32.join(dir, name);
      if (e && typeof e.isDirectory === 'function' && e.isDirectory()) {
        if (!/^(saved|saves|logs?|cache|content|engine|binaries)$/i.test(name)) walk(full, depth + 1);
      } else if (/^achievements?\.(ini|json)$/i.test(name)) out.push(full);
    }
  };
  walk(installLocation, 0);
  return out;
}
// Lê emuladores + pasta do jogo + Hydra DB; devolve lista mesclada,
// arquivos, fontes e — sem fonte — o motivo p/ a UI explicar.
function readLocalAchievements(env, appid, installLocation, fsImpl = fs, opts = {}) {
  const detectedAppid = /^\d+$/.test(String(appid || ''))
    ? String(appid) : detectAppIdInInstallDir(installLocation, fsImpl);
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
    reason = 'Nenhum arquivo de conquistas achado nos lugares dos emuladores '
      + '(Goldberg/GSE, CODEX, RUNE, EMPRESS, OnlineFix, SmartSteamEmu, SKIDROW, ALI213, 3DMGAME, CreamAPI), '
      + 'na pasta do jogo nem nos dados do Hydra. '
      + (detectedAppid ? '' : 'Também não identifiquei o appid deste jogo (nem pelo nome, nem na pasta dele), o que limita a busca. ')
      + 'Se o emulador não grava conquistas em arquivo, não há o que mostrar.';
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
function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&');
}
function stripHtmlTags(s) {
  return decodeHtmlEntities(String(s || '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}
// Nome comparável entre apiName do emulador (ACH_FIRST_BLOOD), nome
// exibido em inglês ("First Blood") e nome localizado: sem acento,
// CamelCase separado, sem prefixo ACH_/achievement_.
function normalizeAchievementName(s) {
  return String(s || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(ach|achievement)\s+/, '')
    .replace(/\s+/g, ' ').trim();
}
function iconKey(url) {
  const base = String(url || '').split(/[?#]/)[0].split('/').pop() || '';
  return base.toLowerCase().replace(/_gray(\.[a-z0-9]+)$/i, '$1');
}
function iconPair(src) {
  const url = decodeHtmlEntities(String(src || '').trim());
  if (!url) return { icon: '', iconGray: '' };
  const gray = /_gray(\.[a-z0-9]+)(\?.*)?$/i.test(url);
  return {
    icon: gray ? url.replace(/_gray(\.[a-z0-9]+)(\?.*)?$/i, '$1$2') : url,
    iconGray: gray ? url
      : url.replace(/(\.[a-z0-9]+)(\?.*)?$/i, '_gray$1$2'),
  };
}
// Parse puro da página pública. Devolve defs
// [{apiName:'', name, description, icon, iconGray, achieved:false,
//   unlockTime:null}] deduplicadas por nome normalizado. Página de
// login/privada/erro (sem achieveRow) devolve [] — nunca inventa total.
function parseSteamAchievementSchemaPage(html) {
  const text = String(html || '');
  const rowRe = /<div[^>]*class\s*=\s*["'][^"']*\bachieveRow\b[^"']*["'][^>]*>/gi;
  const starts = [];
  let m;
  while ((m = rowRe.exec(text))) starts.push(m.index);
  const out = [], seen = new Set();
  for (let i = 0; i < starts.length; i++) {
    const chunk = text.slice(starts[i],
      i + 1 < starts.length ? starts[i + 1] : undefined);
    const holder = (chunk.match(/achieveTxtHolder[\s\S]*$/i) || [chunk])[0];
    const name = stripHtmlTags((holder.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1])
      || stripHtmlTags((chunk.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1]);
    if (!name) continue;
    const key = normalizeAchievementName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const description = stripHtmlTags(
      (holder.match(/<h5[^>]*>([\s\S]*?)<\/h5>/i) || [])[1]);
    const img = chunk.match(/<img[^>]*\bsrc\s*=\s*["']([^"']+)["']/i);
    const { icon, iconGray } = iconPair(img ? img[1] : '');
    // apiName quando a página expõe (data-*); normalmente não expõe.
    const api = chunk.match(/data-(?:api-?name|achievement(?:-?name|-?id)?)\s*=\s*["']([^"']+)["']/i);
    out.push({ apiName: api ? decodeHtmlEntities(api[1]) : '', name,
      description, icon, iconGray, achieved: false, unlockTime: null });
  }
  return out;
}
function steamAchievementSchemaUrls(appid, opts = {}) {
  const id = String(appid || '').trim();
  if (!/^\d+$/.test(id)) return [];
  const lang = opts.language === undefined ? 'portuguese' : opts.language;
  const q = lang ? `?l=${encodeURIComponent(lang)}` : '';
  return [
    `https://steamcommunity.com/stats/${id}/achievements/${q}`,
    `https://steamcommunity.com/app/${id}/achievements${q}`,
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
  const local = (localList || []).filter(Boolean);
  const unlockedLocal = local.filter(a => a.achieved).length;
  if (!schema.length) {
    const list = local.map(a => ({
      apiName: a.apiName || '', name: a.name || String(a.apiName || '').replace(/_/g, ' '),
      description: a.description || '', achieved: Boolean(a.achieved),
      unlockTime: a.unlockTime || null,
      icon: a.icon || '', iconGray: a.iconGray || a.icongray || '',
    }));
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
    const keys = [
      `n:${normalizeAchievementName(a.apiName)}`,
      `n:${normalizeAchievementName(a.name)}`,
      `i:${iconKey(a.icon || a.iconGray || a.icongray)}`,
    ].filter(k => k.length > 2);
    let idx = keys.map(k => byKey.get(k)).find(v => v !== undefined);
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
      name: d.name || (a && a.name) || String(d.apiName || '').replace(/_/g, ' '),
      description: d.description || (a && a.description) || '',
      achieved: Boolean(a && a.achieved),
      unlockTime: a ? (a.unlockTime || null) : null,
      icon: d.icon || (a && a.icon) || pair.icon,
      iconGray: d.iconGray || d.icongray || (a && (a.iconGray || a.icongray)) || pair.iconGray,
    };
  });
  for (const a of unmatched) {
    list.push({ apiName: a.apiName || '',
      name: a.name || String(a.apiName || '').replace(/_/g, ' '),
      description: a.description || '', achieved: Boolean(a.achieved),
      unlockTime: a.unlockTime || null,
      icon: a.icon || '', iconGray: a.iconGray || a.icongray || '' });
  }
  const unlocked = list.filter(a => a.achieved).length;
  const total = schema.length + unmatched.length;
  return { list, unlocked, total, totalKnown: true, schemaFound: true,
    summary: { unlocked, total, totalKnown: true } };
}
// Normaliza a resposta do fetchFn injetável: string, {ok,status,text}
// (fetchJson do main), Response ({ok,text()}) ou {data/body/html}.
async function fetchFnText(fetchFn, url) {
  const res = await fetchFn(url);
  if (typeof res === 'string') return { ok: true, status: 200, text: res };
  if (!res || typeof res !== 'object') return { ok: false, status: 0, text: '' };
  let text = '';
  if (typeof res.text === 'function') text = await res.text();
  else text = res.text || res.data || res.body || res.html || '';
  const status = Number(res.status || (res.ok === false ? 0 : 200));
  return { ok: res.ok !== false && status < 400, status, text: String(text || '') };
}
// Busca o schema público (sem chave). Tenta stats/ e depois app/;
// busca também em inglês (opts.alsoEnglish, padrão true quando o
// idioma principal não é inglês) só p/ casar apiName do emulador,
// guardando englishName em cada def (casamento por ícone/posição).
// Nunca lança: falha de rede/login devolve schemaFound:false, list:[].
async function fetchSteamAchievementSchema(appid, fetchFn, opts = {}) {
  const id = String(appid || '').trim();
  const empty = { appid: id, list: [], total: null, totalKnown: false,
    schemaFound: false, sourceUrl: '', urlsTried: [] };
  if (!/^\d+$/.test(id) || typeof fetchFn !== 'function') return empty;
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
// Atalho p/ o main: busca schema + cruza com as locais num passo.
// Sem appid/fetch/schema: total:null (UI: "X desbloqueadas").
// opts.schema: schema já em cache (lista de defs) pula o fetch.
async function fetchLocalAchievementsWithSchema(appid, localList, fetchFn, opts = {}) {
  const local = localList || [];
  let schema = Array.isArray(opts.schema) ? opts.schema : null;
  let schemaMeta = null;
  if (!schema) {
    schemaMeta = await fetchSteamAchievementSchema(appid, fetchFn, opts);
    schema = schemaMeta.list;
  }
  const merged = mergeSchemaWithLocal(schema, local);
  return { ...merged, appid: String(appid || ''),
    source: merged.schemaFound ? 'steam-schema+local' : 'local',
    sourceUrl: schemaMeta ? schemaMeta.sourceUrl : '',
    localSummary: summarizeAchievements(local),
    reason: merged.schemaFound ? ''
      : 'Não consegui buscar a lista completa de conquistas na página pública da Steam; mostrando só as desbloqueadas locais.' };
}
module.exports = {
  parseGoldbergJson, parseAchievementsIni, parseAchievementFile,
  mergeAchievements, diffUnlocked, candidateFiles, readLocalAchievements,
  achievementBaseDirs, discoverLocalAchievementAppIds,
  summarizeAchievements, detectAppIdInInstallDir,
  hydraDataDirs, parseHydraAchievementsText, scanHydraAchievements,
  readHydraAchievements, discoverHydraAchievementAppIds,
  installDirAchievementFiles,
  normalizeAchievementName, parseSteamAchievementSchemaPage,
  parseSteamAchievementsSchemaPage: parseSteamAchievementSchemaPage,
  steamAchievementSchemaUrls, mergeSchemaWithLocal,
  fetchSteamAchievementSchema, fetchLocalAchievementsWithSchema,
};
