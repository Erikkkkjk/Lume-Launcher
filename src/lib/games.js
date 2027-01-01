const fs = require('fs');
const path = require('path');
const { parseKeyValues } = require('./keyvalues');
const { str, strTrim, lower, asArray, nowMs, direntName, numericAppid, blankArt, winJoin, winDir, jsonParse, max, fillEmptyFields, bool, unique, keys, values, entries } = require('./text');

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
const STEAM_COVER_FILES = 'library_600x900_2x.jpg|library_600x900.jpg|capsule_616x353.jpg|capsule_231x87.jpg|header.jpg|library_hero.jpg|logo.png|icon.jpg'.split('|');
const STEAM_HERO_FILES = 'library_hero.jpg|capsule_616x353.jpg|header.jpg|capsule_231x87.jpg|library_600x900_2x.jpg|library_600x900.jpg|logo.png|icon.jpg'.split('|');
const STEAM_WIDE_FILES = 'capsule_616x353.jpg|header.jpg|capsule_231x87.jpg|library_hero.jpg|logo.png|icon.jpg'.split('|');
const STEAM_ICON_FILES = 'icon.jpg|capsule_231x87.jpg|capsule_616x353.jpg|header.jpg|library_600x900.jpg|logo.png'.split('|');
// URL irmã: troca o arquivo final mantendo a pasta (com hash, se houver).
function steamAssetSiblingUrl(url, filename) {
  const m = str(url).match(/^(https:\/\/[^?#]+\/)[^/?#]+(?:[?#].*)?$/i);
  return m ? m[1] + filename : '';
}
function knownArtUrls(opts = {}) {
  return [opts.tinyImage, opts.headerImage, opts.capsuleImage,
    opts.capsuleImageV5, opts.iconUrl].filter(Boolean);
}
function steamAssetUrls(appid, filename, opts = {}) {
  const urls = [];
  const add = u => { if (u && !urls.includes(u)) urls.push(u); };
  // URL exata devolvida pela loja entra na frente do seu arquivo. Cada
  // arte pode viver numa pasta com hash DIFERENTE na CDN nova, por isso
  // guardamos todas as URLs exatas conhecidas (tiny/header/capsule/icon)
  // e tentamos a irmã de cada uma — uma delas costuma acertar a pasta.
  for (const known of knownArtUrls(opts)) {
    if (known.split(/[?#]/)[0].endsWith('/' + filename)) add(known);
  }
  for (const known of knownArtUrls(opts)) {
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
  const id = strTrim(appid);
  if (!/^\d+$/.test(id)) return { cover: [], hero: [], header: [], logo: [], icon: [] };
  const chain = files => unique(files.flatMap(f => steamAssetUrls(id, f, opts)));
  return { cover: chain(STEAM_COVER_FILES), hero: chain(STEAM_HERO_FILES),
    header: chain(STEAM_WIDE_FILES), logo: steamAssetUrls(id, 'logo.png', opts),
    icon: chain(STEAM_ICON_FILES) };
}
// Campos de arte do jogo. cover/header/hero/capsule/logo mantêm as URLs
// legadas de sempre (compatibilidade); as listas *Candidates são a
// cadeia completa que main/renderer devem percorrer no fallback.
function steamCoverUrls(appid, opts = {}) {
  const id = strTrim(appid);
  const base = `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}`;
  const c = steamArtCandidates(id, opts);
  const hasKnown = knownArtUrls(opts).length > 0;
  // Com URL conhecida da loja (hash), o campo único é a primeira
  // candidata real — quem só lê o campo único também acerta jogo
  // pós-migração da CDN. Sem ela, mantém o legado de sempre.
  const legacy = { cover: 'library_600x900.jpg', header: 'header.jpg',
    hero: 'library_hero.jpg', logo: 'logo.png', icon: 'icon.jpg' };
  const out = { capsule: hasKnown
    ? (c.header.find(u => u.includes('capsule_616x353')) || `${base}/capsule_616x353.jpg`)
    : `${base}/capsule_616x353.jpg` };
  for (const kind of keys(legacy)) {
    out[kind] = hasKnown ? c[kind][0] : `${base}/${legacy[kind]}`;
    out[`${kind}Candidates`] = c[kind];
  }
  return out;
}
// Entrada do artCache (store.artCache[normalizeName(nome)]) a partir do
// match do storesearch/appdetails: guarda o appid achado E todas as URLs
// exatas com hash (tiny/header/capsule/icon), senão o próximo rescan
// perde justamente a URL que funcionava.
// URLs conhecidas de uma entrada do cache (aceita nomes legados).
function knownFromEntry(entry) {
  const { tinyImage, headerImage, capsuleImage, capsuleImageV5, iconUrl } = entry;
  return { tinyImage, headerImage, capsuleImage, capsuleImageV5, iconUrl };
}
function hasHashedArtUrl(entry) {
  if (!entry) return false;
  return knownArtUrls(knownFromEntry(entry))
    .some(u => /\/steam\/apps\/\d+\/[0-9a-f]{16,}\//i.test(u));
}
// Arte COMPROVADA x chute: a cadeia Steam sem hash é só URL chutada da
// CDN (pode ser 404 em tudo — ZZZ/MoonSweepers na v0.4.6). Comprovada é
// URL Steam com hash OU capa vinda de fonte não-Steam (epic/epic-cms/
// gog/web-*/wikipedia). Entrada v3 só com chute Steam NÃO é acerto:
// retenta a cada atualização, senão o placeholder congela por 30 dias.
function artEntrySources(entry) {
  const list = entry && Array.isArray(entry.sources) ? entry.sources
    : (entry && entry.source ? [entry.source] : []);
  return list.map(s => lower(s)).filter(Boolean);
}
function hasNonSteamArtSource(entry) {
  return artEntrySources(entry).some(s => s !== 'steam');
}
const STEAM_HASH_URL = /\/steam\/apps\/\d+\/[0-9a-f]{16,}\//i;
function hasProvenArt(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (hasHashedArtUrl(entry)) return true;
  const cover = asArray(entry.art && entry.art.cover);
  // Capa guardada com hash (mesmo sem os campos tiny/header) comprova;
  // capa de host que não é a CDN Steam também (veio de outra fonte,
  // mesmo se uma entrada antiga perdeu a lista de fontes).
  if (cover.some(u => STEAM_HASH_URL.test(str(u))
    || (/^https:\/\//i.test(str(u))
      && !/steamstatic\.com/i.test(String(u))))) return true;
  return cover.length > 0 && hasNonSteamArtSource(entry);
}
// Mescla duas entradas do mesmo jogo sem perder URL boa: campo vazio do
// novo não apaga o antigo; URL com hash vence chute sem hash.
function mergeArtCacheEntry(prev, next, now = nowMs()) {
  if (!prev) return next || null;
  if (!next) return prev;
  const out = { ...prev, ...next, at: now };
  fillEmptyFields(out, prev, ['name', 'tinyImage', 'headerImage',
    'capsuleImage', 'capsuleImageV5', 'iconUrl', 'source', 'sources', 'art']);
  // Retry que só achou chute Steam não rebaixa arte comprovada anterior.
  if (hasProvenArt(prev) && hasArtUrls(prev, 'cover') && !hasProvenArt(next)) {
    out.art = prev.art; out.sources = prev.sources; out.source = prev.source;
  }
  out.v = max(prev.v || 2, next.v || 2);
  // complete = capa+ícone+hero COMPROVADOS (v3) ou URL com hash (v2);
  // chute Steam sozinho nunca é complete, mesmo com os 3 tipos na lista.
  out.complete = hasArtUrls(out)
    ? bool(hasProvenArt(out) && hasArtUrls(out, 'cover')
      && hasArtUrls(out, 'icon') && hasArtUrls(out, 'hero'))
    : hasHashedArtUrl(out);
  delete out.missAt; delete out.missExpiresAt; delete out.staleAt; delete out.retryArt;
  return out;
}
// Estado do cache de arte — o coração do bug "ZZZ sem capa" (v0.4.4):
// (1) missAt bloqueava nova busca por 7 dias; (2) acerto antigo só com
// appid (sem URL com hash) curto-circuitava para sempre, gerando só
// URLs chutadas que dão 404 na CDN nova. Regra v0.4.5: falha e acerto
// incompleto são tentados de novo a CADA atualização de biblioteca,
// com teto de tentativas por sessão (createArtRetryTracker). Acerto
// completo (com hash) vale por 30 dias.
const ART_CACHE_TTL_MS = 30 * 24 * 3600 * 1000;
// v3 (lib/art.js, multi-fonte): entry.art = {cover:[],icon:[],hero:[],
// logo:[],header:[]} com as URLs que funcionaram, mesmo sem appid Steam
// (jogo só na Epic/GOG/web). Acerto v3 com capa COMPROVADA (hash Steam
// ou fonte não-Steam) vale pelo mesmo TTL de 30 dias; sem capa, ou só
// com chute Steam sem hash, é incompleto e retenta a cada atualização
// (v0.4.7: era esse o placeholder congelado do ZZZ/MoonSweepers).
// Falha v3 traz missExpiresAt curto (6h) — antes disso não martela as
// fontes de novo; falha antiga sem expiração continua retentando a
// cada atualização (v0.4.5).
function hasArtUrls(entry, kind) {
  const art = entry && entry.art;
  if (!art || typeof art !== 'object') return false;
  if (kind) return Array.isArray(art[kind]) && art[kind].length > 0;
  return 'cover icon hero logo header'.split(' ')
    .some(k => Array.isArray(art[k]) && art[k].length > 0);
}
function artCacheState(entry, now = nowMs(), opts = {}) {
  const ttl = opts.ttlMs || ART_CACHE_TTL_MS;
  const state = (status, shouldRetry, reason) => ({ status, shouldRetry, reason });
  if (!entry || typeof entry !== 'object') return state('none', true, 'sem-cache');
  const stale = () => entry.retryArt || entry.staleAt
    ? state('stale', true, 'marcado-para-retry')
    : entry.at && now - entry.at > ttl
      ? state('stale', true, 'cache-vencido') : null;
  if (hasArtUrls(entry)) {
    const st = stale();
    if (st) return st;
    if (!hasArtUrls(entry, 'cover')) return state('incomplete', true, 'sem-capa');
    if (!hasProvenArt(entry)) {
      // Só chute Steam sem hash: a cadeia pode ser 404 inteira e o
      // renderer cai no placeholder — retenta, mantendo a reserva.
      return state('incomplete', true, 'so-chute-steam-sem-hash');
    }
    return state('hit', false, 'arte-multi-fonte');
  }
  if (entry.missAt && !numericAppid(entry.appid)) {
    return entry.missExpiresAt && now < entry.missExpiresAt && !opts.force
      ? state('miss', false, 'falha-recente')
      : state('miss', true, 'falha-anterior-invalidada');
  }
  // Entrada sem art (formato v2, pré-multi-fonte) não é mais lida:
  // retenta a busca e grava v3 (instalação atual já está em 0.5.x).
  return state('none', true, 'cache-sem-arte');
}
// Invalida falhas do cache inteiro no início de uma atualização de
// biblioteca: miss some; acerto incompleto fica como reserva (appid p/
// conquistas) mas marcado retryArt p/ a busca rodar de novo. Devolve
// {cache, invalidated:[chaves]} sem mutar o objeto recebido.
function invalidateFailedArtCache(cache, now = nowMs()) {
  const out = {}, invalidated = [];
  for (const [key, entry] of entries(cache || {})) {
    const st = artCacheState(entry, now);
    // Falha v3 ainda dentro da expiração curta fica (não martela fonte);
    // o resto do miss/none some p/ retentar nesta atualização.
    if ((st.status === 'miss' && st.shouldRetry) || st.status === 'none') {
      invalidated.push(key); continue;
    }
    if (st.shouldRetry) {
      out[key] = { ...entry, retryArt: true, staleAt: now };
      invalidated.push(key);
    } else out[key] = entry;
  }
  return { cache: out, invalidated };
}
// Teto de tentativas por sessão (por jogo): a busca pode falhar a cada
// atualização, mas não vira martelada infinita na loja com o app aberto.
function createArtRetryTracker(limitPerSession = 3) {
  const counts = new Map();
  const limit = max(1, Number(limitPerSession) || 3);
  return {
    limit,
    attempts: key => counts.get(String(key)) || 0,
    shouldAttempt: key => (counts.get(String(key)) || 0) < limit,
    recordAttempt(key) {
      const k = String(key);
      counts.set(k, (counts.get(k) || 0) + 1);
      return counts.get(k);
    },
    reset: () => counts.clear(),
  };
}
// appdetails (filters=basic) -> metadados p/ cache/nome/DLC. É daqui que
// sai a confirmação de DLC (type + fullgame) e as URLs exatas de
// header/capsule com hash — nunca chute por nome.
// Nó data do appdetails, ou null se a Steam não confirmou o appid.
function steamAppData(json, appid) {
  const id = strTrim(appid);
  const node = json && (json[id] || json[Number(id)]);
  const data = node && node.success ? node.data : null;
  return data && typeof data === 'object' ? data : null;
}
function parseSteamAppDetails(json, appid) {
  const id = strTrim(appid);
  const data = steamAppData(json, id);
  if (!data) return null;
  const type = lower(data.type);
  const fullgame = data.fullgame && typeof data.fullgame === 'object' ? data.fullgame : null;
  const parentAppid = numericAppid(fullgame && fullgame.appid);
  return {
    appid: String(data.steam_appid || id), name: str(data.name),
    type, isDlc: type === 'dlc', parentAppid,
    parentName: fullgame ? str(fullgame.name) : '',
    headerImage: str(data.header_image),
    capsuleImage: str(data.capsule_image),
    capsuleImageV5: str(data.capsule_imagev5),
    iconUrl: str(data.icon),
    dlcAppids: Array.isArray(data.dlc) ? data.dlc.map(String).filter(x => /^\d+$/.test(x)) : [],
    isFree: bool(data.is_free),
    description: str(data.short_description).replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, 600),
  };
}
function parseLibraryFolders(text) {
  const root = parseKeyValues(text);
  const folders = root.libraryfolders || root.LibraryFolders || {};
  const out = [];
  for (const v of values(folders)) {
    if (typeof v === 'string') out.push(v);
    else if (v && typeof v.path === 'string') out.push(v.path);
  }
  return unique(out);
}

// Ferramentas/redistribuíveis da Steam que aparecem como "jogo" instalado
// (ex.: Steamworks Common Redistributables no print do Erik). Não são jogos.
const STEAM_TOOL_APPIDS = new Set('228980|1070560|1391110|1628350|858280|930400|961940|1161040|1245040|1420170|1493710|1887720|2180100|2348590|2805730|250820'.split('|'));
const STEAM_TOOL_NAME = /(steamworks common redistributables|^proton\b|steam linux runtime|^steamvr\b|\bdedicated server\b|\bsdk\b)/i;
function isSteamTool(appid, name) {
  return STEAM_TOOL_APPIDS.has(String(appid)) || STEAM_TOOL_NAME.test(strTrim(name));
}
// Nome inútil vindo do appmanifest: vazio ou o padrão "appid_304050" que
// alguns jogos têm gravado no manifesto. Precisa buscar o nome real.
function isUselessSteamName(name, appid) {
  const n = strTrim(name);
  // Inclui os provisórios de versões antigas ("Jogo Steam 1145360"):
  // tratá-los como nome real era o que os tornava eternos.
  return !n || /^(\d{3,}$|appid[_\s-]?\d+$|jogo (steam|da epic)\b.*\d|buscando nome)/i.test(n);
}
function parseAppManifest(text, libraryPath) {
  const root = parseKeyValues(text);
  const app = root.AppState || root.appstate || {};
  const appid = strTrim(app.appid);
  if (!appid) return null;
  const rawName = strTrim(app.name);
  if (isSteamTool(appid, rawName)) return null;
  const needsName = isUselessSteamName(rawName, appid);
  const installDirName = String(app.installdir || rawName || appid);
  const installLocation = libraryPath ? winJoin(libraryPath, 'steamapps', 'common', installDirName) : '';
  return {
    id: `steam:${appid}`, source: 'steam', appid, installed: true, accountPlaytimeMinutes: null,
    type: '', isDlc: false, parentAppid: '',
    // Enquanto o nome real não vem da loja, usa a pasta de instalação
    // limpa (quase sempre é o nome do jogo); sem pasta útil, provisório
    // honesto — nunca "appid_XXXX" nem número cru na tela.
    name: needsName
      ? (installDirName && !isUselessSteamName(installDirName, appid)
        ? prettifyAppName(installDirName) : 'Buscando nome…')
      : rawName,
    needsName, namePending: needsName,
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
  return str(appName)
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}
function parseEpicManifest(jsonText) {
  let m; try { m = jsonParse(jsonText); } catch { return null; }
  if (!m || typeof m !== 'object') return null;
  const appName = strTrim(m.AppName || m.AppId);
  const catalogItemId = strTrim(m.CatalogItemId);
  const displayName = strTrim(m.DisplayName);
  const name = displayName || prettifyAppName(appName);
  if (!name || (!appName && !catalogItemId)) return null;
  const installLocation = strTrim(m.InstallLocation);
  const launchExeRaw = strTrim(m.LaunchExecutable);
  // Incompleto de verdade = download não terminou: sem pasta ou sem exe.
  // Se tem pasta + exe, o jogo está instalado mesmo com a flag ligada.
  if (m.bIsIncomplete && (!installLocation || !launchExeRaw)) return null;
  let launchExecutable = '';
  if (launchExeRaw) {
    launchExecutable = path.win32.isAbsolute(launchExeRaw)
      ? launchExeRaw
      : (installLocation ? winJoin(installLocation, launchExeRaw) : launchExeRaw);
  }
  let launchUri = '';
  if (m.CatalogNamespace && catalogItemId && appName) {
    const target = [m.CatalogNamespace, catalogItemId, appName].map(encodeURIComponent).join('%3A');
    launchUri = `com.epicgames.launcher://apps/${target}?action=launch&silent=true`;
  }
  // DLC da Epic instalada: só marca com confirmação do manifesto
  // (jogo base nomeado), nunca por nome parecido.
  const mainGameAppName = strTrim(m.MainGameAppName || m.mainGameAppName);
  const isDlc = bool(mainGameAppName && mainGameAppName !== appName)
    || /^(dlc|addon)$/i.test(str(m.AppType || m.appType));
  return {
    id: `epic:${appName || catalogItemId}`, source: 'epic', appid: appName || catalogItemId,
    installed: true, accountPlaytimeMinutes: null,
    type: isDlc ? 'dlc' : '', isDlc, parentAppid: mainGameAppName,
    namespace: str(m.CatalogNamespace), catalogItemId,
    name, installLocation,
    executable: launchExecutable, launchUri, ...blankArt(),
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
  if (programData) add(winJoin(programData, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'));
  const allUsers = env.ALLUSERSPROFILE;
  if (allUsers) add(winJoin(allUsers, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'));
  add('C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests');
  if (registryValues.appDataPath) {
    // AppDataPath costuma apontar para ...\EpicGamesLauncher\Data
    add(winJoin(registryValues.appDataPath, 'Manifests'));
    add(winJoin(registryValues.appDataPath, 'Data', 'Manifests'));
  }
  if (registryValues.launcherPath) {
    add(winJoin(winDir(registryValues.launcherPath), 'Data', 'Manifests'));
  }
  return dirs;
}
function scanEpicManifests(dir, fsImpl = fs, depth = 0) {
  let dirEntries = [];
  try { dirEntries = fsImpl.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const games = [];
  const join = dir.includes('\\') ? path.win32.join : path.join;
  for (const entry of dirEntries) {
    const name = direntName(entry);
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
  mergeArtCacheEntry, hasHashedArtUrl, hasArtUrls, artCacheState,
  hasProvenArt, hasNonSteamArtSource,
  invalidateFailedArtCache, createArtRetryTracker,
  ART_CACHE_TTL_MS, parseSteamAppDetails, steamAppData,
  parseLibraryFolders, parseAppManifest, scanSteamLibrary,
  parseEpicManifest, scanEpicManifests, scanEpic, epicManifestDirs,
  isSteamTool, isUselessSteamName, prettifyAppName,
};
