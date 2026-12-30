// Conquistas locais estilo Hydra: lê (só leitura) arquivos de emuladores
// Steam — Goldberg/GSE (JSON), CODEX/RUNE/EMPRESS/OnlineFix/SmartSteamEmu
// e similares (INI). Parsers tolerantes: formato varia por emulador/versão.
const fs = require('fs');
const path = require('path');

const truthy = v => v === true || v === 1 || /^(1|true|yes)$/i.test(String(v).trim());
function normEntry(apiName, achieved, unlockTime) {
  return { apiName: String(apiName), achieved: Boolean(achieved),
    unlockTime: Number(unlockTime) > 0 ? Number(unlockTime) : null };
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
        flag == null ? Number(t) > 0 : truthy(flag), t);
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
      if (/^(achieved|unlocked|earned|isachieved)$/i.test(key)) put(section, truthy(val));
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
    const prev = out.get(a.apiName);
    out.set(a.apiName, normEntry(a.apiName, a.achieved || (prev && prev.achieved),
      a.unlockTime || (prev && prev.unlockTime)));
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
  'ALI213', '3DM', '3DMGAME', 'CreamAPI'];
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
// Lê os arquivos que existirem; devolve lista mesclada + arquivos achados.
function readLocalAchievements(env, appid, installLocation, fsImpl = fs) {
  const lists = [], found = [];
  for (const file of candidateFiles(env, appid, installLocation)) {
    try {
      const text = fsImpl.readFileSync(file, 'utf8');
      const list = parseAchievementFile(file, text);
      if (list.length) { lists.push(list); found.push(file); }
    } catch { /* não existe: normal */ }
  }
  return { list: mergeAchievements(lists), files: found };
}
module.exports = {
  parseGoldbergJson, parseAchievementsIni, parseAchievementFile,
  mergeAchievements, diffUnlocked, candidateFiles, readLocalAchievements,
  achievementBaseDirs, discoverLocalAchievementAppIds,
};
