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
function summarizeAchievements(list) {
  const items = list || [];
  return { unlocked: items.filter(a => a && a.achieved).length, total: items.length };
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
module.exports = {
  parseGoldbergJson, parseAchievementsIni, parseAchievementFile,
  mergeAchievements, diffUnlocked, candidateFiles, readLocalAchievements,
  achievementBaseDirs, discoverLocalAchievementAppIds,
  summarizeAchievements, detectAppIdInInstallDir,
  hydraDataDirs, parseHydraAchievementsText, scanHydraAchievements,
  readHydraAchievements, discoverHydraAchievementAppIds,
  installDirAchievementFiles,
};
