const fs = require('fs');
const path = require('path');
const { parseKeyValues } = require('./keyvalues');

// ---------- Arte da Steam: cadeia ordenada de candidatas ----------
// Jogo recente (ex.: Zenless Zone Zero, appid 4162040) não tem arte no
// caminho legado cdn.../steam/apps/<appid>/... — a CDN migrou para
// shared.../store_item_assets/steam/apps/<appid>/<hash>/..., e o <hash>
// só aparece em URL que a loja devolve (tiny_image do storesearch,
// header_image do appdetails). Por isso a cadeia tenta, para cada
// arquivo, nesta ordem: (1) irmão da URL com hash conhecida, (2) caminho
// novo sem hash, (3) caminho legado. Quem exibe percorre a lista no erro
// de imagem e só cai no placeholder com nome se TODAS falharem — nunca
// imagem quebrada. Se nem o appid tiver arte, o main busca pelo nome no
// storesearch (pickSteamSearchMatch em scan.js) e guarda appid +
// tinyImage no artCache (artCacheEntry/steamArtFromCache abaixo).
const STEAM_COVER_FILES = ['library_600x900_2x.jpg', 'library_600x900.jpg',
  'capsule_616x353.jpg', 'capsule_231x87.jpg', 'header.jpg',
  'library_hero.jpg', 'logo.png', 'icon.jpg'];
const STEAM_HERO_FILES = ['library_hero.jpg', 'capsule_616x353.jpg',
  'header.jpg', 'capsule_231x87.jpg', 'library_600x900_2x.jpg',
  'library_600x900.jpg', 'logo.png', 'icon.jpg'];
const STEAM_WIDE_FILES = ['capsule_616x353.jpg', 'header.jpg',
  'capsule_231x87.jpg', 'library_hero.jpg', 'logo.png', 'icon.jpg'];
// URL irmã: troca o arquivo final mantendo a pasta (com hash, se houver).
function steamAssetSiblingUrl(url, filename) {
  const m = String(url || '').match(/^(https:\/\/[^?#]+\/)[^/?#]+(?:[?#].*)?$/i);
  return m ? m[1] + filename : '';
}
function steamAssetUrls(appid, filename, opts = {}) {
  const urls = [];
  const add = u => { if (u && !urls.includes(u)) urls.push(u); };
  // URL exata devolvida pela loja entra na frente do seu arquivo.
  for (const known of [opts.tinyImage, opts.headerImage]) {
    if (known && known.split(/[?#]/)[0].endsWith('/' + filename)) add(known);
  }
  for (const known of [opts.tinyImage, opts.headerImage]) {
    add(steamAssetSiblingUrl(known, filename));
  }
  if (filename === 'icon.jpg' && opts.iconHash) {
    add(`https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/${appid}/${opts.iconHash}.jpg`);
  }
  add(`https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/${filename}`);
  add(`https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/${filename}`);
  return urls;
}
function steamArtCandidates(appid, opts = {}) {
  const id = String(appid || '').trim();
  if (!/^\d+$/.test(id)) return { cover: [], hero: [], header: [], logo: [] };
  const chain = files => [...new Set(files.flatMap(f => steamAssetUrls(id, f, opts)))];
  return { cover: chain(STEAM_COVER_FILES), hero: chain(STEAM_HERO_FILES),
    header: chain(STEAM_WIDE_FILES), logo: steamAssetUrls(id, 'logo.png', opts) };
}
// Campos de arte do jogo. cover/header/hero/capsule/logo mantêm as URLs
// legadas de sempre (compatibilidade); as listas *Candidates são a
// cadeia completa que main/renderer devem percorrer no fallback.
function steamCoverUrls(appid, opts = {}) {
  const id = String(appid || '').trim();
  const base = `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}`;
  const c = steamArtCandidates(id, opts);
  return {
    cover: `${base}/library_600x900.jpg`,
    header: `${base}/header.jpg`,
    hero: `${base}/library_hero.jpg`,
    capsule: `${base}/capsule_616x353.jpg`,
    logo: `${base}/logo.png`,
    coverCandidates: c.cover, heroCandidates: c.hero,
    headerCandidates: c.header, logoCandidates: c.logo,
  };
}
// Entrada do artCache (store.artCache[normalizeName(nome)]) a partir do
// match do storesearch: guarda o appid achado E a tiny_image com hash,
// senão o próximo rescan perde justamente a URL que funcionava.
function artCacheEntry(match, now = Date.now()) {
  if (!match || !/^\d+$/.test(String(match.appid || ''))) return null;
  return { appid: String(match.appid), name: match.name || '',
    tinyImage: match.tinyImage || match.tiny_image || '',
    headerImage: match.headerImage || match.header_image || '', at: now };
}
// Arte a partir do cache (ou do match recém-achado): {appid, ...campos}.
function steamArtFromCache(entry) {
  if (!entry || !/^\d+$/.test(String(entry.appid || ''))) return null;
  return { appid: String(entry.appid),
    ...steamCoverUrls(entry.appid, { tinyImage: entry.tinyImage || entry.tiny_image,
      headerImage: entry.headerImage || entry.header_image }) };
}
function steamArtFromSearchMatch(match) {
  return steamArtFromCache(artCacheEntry(match));
}
function parseLibraryFolders(text) {
  const root = parseKeyValues(text);
  const folders = root.libraryfolders || root.LibraryFolders || {};
  const out = [];
  for (const v of Object.values(folders)) {
    if (typeof v === 'string') out.push(v);
    else if (v && typeof v.path === 'string') out.push(v.path);
  }
  return [...new Set(out)];
}

// Ferramentas/redistribuíveis da Steam que aparecem como "jogo" instalado
// (ex.: Steamworks Common Redistributables no print do Erik). Não são jogos.
const STEAM_TOOL_APPIDS = new Set([
  '228980', // Steamworks Common Redistributables
  '1070560', // Steam Linux Runtime 1.0 (scout)
  '1391110', // Steam Linux Runtime 2.0 (soldier)
  '1628350', // Steam Linux Runtime 3.0 (sniper)
  '858280', '930400', '961940', '1161040', '1245040', '1420170',
  '1493710', '1887720', '2180100', '2348590', '2805730', // Proton (várias versões)
  '250820', // SteamVR
]);
const STEAM_TOOL_NAME = /^(steamworks common redistributables|proton\b.*|steam linux runtime.*|steamvr\b.*|.*\bdedicated server\b.*|.*\bsdk\b.*)$/i;
function isSteamTool(appid, name) {
  return STEAM_TOOL_APPIDS.has(String(appid)) || STEAM_TOOL_NAME.test(String(name || '').trim());
}
// Nome inútil vindo do appmanifest: vazio ou o padrão "appid_304050" que
// alguns jogos têm gravado no manifesto. Precisa buscar o nome real.
function isUselessSteamName(name, appid) {
  const n = String(name || '').trim();
  return !n || new RegExp(`^appid[_\\s-]?${appid}$`, 'i').test(n) || /^appid[_\\s-]?\d+$/i.test(n);
}
function parseAppManifest(text, libraryPath) {
  const root = parseKeyValues(text);
  const app = root.AppState || root.appstate || {};
  const appid = String(app.appid || '').trim();
  if (!appid) return null;
  const rawName = String(app.name || '').trim();
  if (isSteamTool(appid, rawName)) return null;
  const needsName = isUselessSteamName(rawName, appid);
  const installDirName = String(app.installdir || rawName || appid);
  const installLocation = libraryPath ? path.win32.join(libraryPath, 'steamapps', 'common', installDirName) : '';
  return {
    id: `steam:${appid}`, source: 'steam', appid, installed: true, accountPlaytimeMinutes: null,
    // Enquanto o nome real não vem da loja, usa a pasta de instalação
    // (quase sempre é o nome do jogo) em vez de "appid_XXXX".
    name: needsName ? (installDirName && !isUselessSteamName(installDirName, appid) ? installDirName : `Jogo Steam ${appid}`) : rawName,
    needsName,
    installLocation,
    sizeBytes: Number(app.SizeOnDisk || 0) || null,
    lastPlayedUnix: Number(app.LastPlayed || 0) || null,
    launchUri: `steam://rungameid/${appid}`,
    ...steamCoverUrls(appid),
  };
}
function scanSteamLibrary(libraryPath, fsImpl = fs) {
  const steamapps = path.join(libraryPath, 'steamapps');
  let files = [];
  try { files = fsImpl.readdirSync(steamapps); } catch { return []; }
  const games = [];
  for (const f of files) {
    if (!/^appmanifest_\d+\.acf$/i.test(f)) continue;
    try {
      const g = parseAppManifest(fsImpl.readFileSync(path.join(steamapps, f), 'utf8'), libraryPath);
      if (g) games.push(g);
    } catch { /* manifesto ilegível: ignora */ }
  }
  return games;
}

// ---------- Epic ----------
// Causas do "Epic não reconhece" na v0.3.0: (1) manifesto sem DisplayName
// era descartado (vários jogos só trazem AppName); (2) bIsIncomplete=true
// descartava jogo já instalado; (3) só um caminho fixo de manifests era
// lido, sem derivar do registro nem das variáveis de ambiente.
function prettifyAppName(appName) {
  return String(appName || '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}
function parseEpicManifest(jsonText) {
  let m; try { m = JSON.parse(jsonText); } catch { return null; }
  if (!m || typeof m !== 'object') return null;
  const appName = String(m.AppName || m.AppId || '').trim();
  const catalogItemId = String(m.CatalogItemId || '').trim();
  const displayName = String(m.DisplayName || '').trim();
  const name = displayName || prettifyAppName(appName);
  if (!name || (!appName && !catalogItemId)) return null;
  const installLocation = String(m.InstallLocation || '').trim();
  const launchExeRaw = String(m.LaunchExecutable || '').trim();
  // Incompleto de verdade = download não terminou: sem pasta ou sem exe.
  // Se tem pasta + exe, o jogo está instalado mesmo com a flag ligada.
  if (m.bIsIncomplete && (!installLocation || !launchExeRaw)) return null;
  let launchExecutable = '';
  if (launchExeRaw) {
    launchExecutable = path.win32.isAbsolute(launchExeRaw)
      ? launchExeRaw
      : (installLocation ? path.win32.join(installLocation, launchExeRaw) : launchExeRaw);
  }
  let launchUri = '';
  if (m.CatalogNamespace && catalogItemId && appName) {
    const target = [m.CatalogNamespace, catalogItemId, appName].map(encodeURIComponent).join('%3A');
    launchUri = `com.epicgames.launcher://apps/${target}?action=launch&silent=true`;
  }
  return {
    id: `epic:${appName || catalogItemId}`, source: 'epic', appid: appName || catalogItemId,
    installed: true, accountPlaytimeMinutes: null,
    namespace: String(m.CatalogNamespace || ''), catalogItemId,
    name, installLocation,
    executable: launchExecutable, launchUri, cover: '', header: '', hero: '', capsule: '', logo: '',
    coverCandidates: [], heroCandidates: [], headerCandidates: [], logoCandidates: [],
    sizeBytes: Number(m.InstallSize || 0) || null,
    lastPlayedUnix: null,
  };
}
// Pastas candidatas de manifests a partir do ambiente e do registro.
// registryValues: { appDataPath, launcherPath } (strings ou null).
function epicManifestDirs(env = {}, registryValues = {}) {
  const dirs = [];
  const add = d => { if (d && !dirs.some(x => x.toLowerCase() === String(d).toLowerCase())) dirs.push(String(d)); };
  const programData = env.ProgramData || env.PROGRAMDATA;
  if (programData) add(path.win32.join(programData, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'));
  const allUsers = env.ALLUSERSPROFILE;
  if (allUsers) add(path.win32.join(allUsers, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'));
  add('C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests');
  if (registryValues.appDataPath) {
    // AppDataPath costuma apontar para ...\EpicGamesLauncher\Data
    add(path.win32.join(registryValues.appDataPath, 'Manifests'));
    add(path.win32.join(registryValues.appDataPath, 'Data', 'Manifests'));
  }
  if (registryValues.launcherPath) {
    add(path.win32.join(path.win32.dirname(registryValues.launcherPath), 'Data', 'Manifests'));
  }
  return dirs;
}
function scanEpicManifests(dir, fsImpl = fs, depth = 0) {
  let entries = [];
  try { entries = fsImpl.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const games = [];
  const join = dir.includes('\\') ? path.win32.join : path.join;
  for (const entry of entries) {
    const name = typeof entry === 'string' ? entry : entry.name;
    const full = join(dir, name);
    const isDir = typeof entry === 'string' ? false : entry.isDirectory();
    if (isDir && depth < 2) { games.push(...scanEpicManifests(full, fsImpl, depth + 1)); continue; }
    if (!name.toLowerCase().endsWith('.item')) continue;
    try {
      const g = parseEpicManifest(fsImpl.readFileSync(full, 'utf8'));
      if (g) games.push(g);
    } catch { /* ignora */ }
  }
  return games;
}
function scanEpic(env = process.env, registryValues = {}, fsImpl = fs) {
  const byId = new Map();
  for (const dir of epicManifestDirs(env, registryValues)) {
    for (const g of scanEpicManifests(dir, fsImpl)) if (!byId.has(g.id)) byId.set(g.id, g);
  }
  return [...byId.values()];
}
module.exports = {
  steamCoverUrls, steamArtCandidates, steamAssetUrls, steamAssetSiblingUrl,
  artCacheEntry, steamArtFromCache, steamArtFromSearchMatch, parseLibraryFolders, parseAppManifest, scanSteamLibrary,
  parseEpicManifest, scanEpicManifests, scanEpic, epicManifestDirs,
  isSteamTool, isUselessSteamName, prettifyAppName,
};
