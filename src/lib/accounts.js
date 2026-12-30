// Contas Steam/Epic: parsers puros (sem rede/Electron) p/ testar com fixtures.
const { parseKeyValues } = require('./keyvalues');
const { steamCoverUrls, isSteamTool, prettifyAppName } = require('./games');

// ---------- Steam ----------
function parseLoginUsers(text) {
  const root = parseKeyValues(text);
  const users = root.users || root.Users || {};
  return Object.entries(users).map(([steamId, u]) => ({
    steamId: String(steamId),
    accountName: (u && u.AccountName) || '',
    personaName: (u && u.PersonaName) || '',
    mostRecent: Boolean(u && (u.MostRecent === '1' || u.mostrecent === '1')),
  })).filter(u => /^\d{17}$/.test(u.steamId));
}
const STEAM_RETURN = 'http://localhost/lume-steam-auth';
function steamOpenIdUrl() {
  const p = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': STEAM_RETURN,
    'openid.realm': 'http://localhost/',
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  });
  return `https://steamcommunity.com/openid/login?${p}`;
}
function steamIdFromClaimedId(v) {
  const m = String(v || '').match(/(\d{17})/);
  return m ? m[1] : '';
}
// Params do retorno OpenID (p/ validar com check_authentication).
function parseOpenIdReturn(url) {
  try {
    const u = new URL(url);
    if (!url.startsWith(STEAM_RETURN)) return null;
    const params = {};
    for (const [k, v] of u.searchParams) params[k] = v;
    const steamId = steamIdFromClaimedId(params['openid.claimed_id']);
    return steamId ? { steamId, params } : null;
  } catch { return null; }
}
function parseOwnedGames(json) {
  const list = (json && json.response && json.response.games) || [];
  return list.filter(g => g && g.appid && g.name && !isSteamTool(g.appid, g.name)).map(g => ({
    id: `steam:${g.appid}`, source: 'steam', appid: String(g.appid), name: String(g.name),
    type: String(g.type || '').toLowerCase(),
    isDlc: String(g.type || '').toLowerCase() === 'dlc',
    parentAppid: String(g.parentAppid || g.fullgameAppid || ''),
    installed: false, installLocation: '', executable: '',
    launchUri: `steam://rungameid/${g.appid}`,
    accountPlaytimeMinutes: Number(g.playtime_forever || 0),
    lastPlayedUnix: Number(g.rtime_last_played || 0) || null,
    sizeBytes: null, ...steamCoverUrls(g.appid),
  }));
}
function parsePlayerSummary(json) {
  const p = json && json.response && json.response.players && json.response.players[0];
  return p ? { steamId: String(p.steamid || ''), personaName: String(p.personaname || '') } : null;
}

// ---------- Steam sem chave: sessão logada (dynamicstore / comunidade) ----------
// store.steampowered.com/dynamicstore/userdata (logado) devolve JSON com
// rgOwnedApps: [appid, ...]. Aceita objeto ou texto; NÃO filtra ferramentas
// aqui — quem monta a biblioteca (steamAccountGames) decide.
function parseDynamicStoreUserdata(input) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch {
      // Texto não-JSON (ex.: HTML de login) ou JSON truncado: tenta resgatar
      // só o array rgOwnedApps, que é uma lista simples de números.
      const m = input.match(/"rgOwnedApps"\s*:\s*\[([0-9,\s]*)\]/);
      if (!m) return [];
      data = { rgOwnedApps: m[1].split(',').map(s => s.trim()).filter(Boolean) };
    }
  }
  const list = data && Array.isArray(data.rgOwnedApps) ? data.rgOwnedApps : [];
  const seen = new Set(), out = [];
  for (const v of list) {
    const id = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(id) || seen.has(id)) continue;
    seen.add(id); out.push(id);
  }
  return out;
}
// Extrai um array JSON balanceado a partir do índice do '[' (tolerante a
// strings com colchetes/escapes). Devolve o texto do array ou ''.
function extractJsonArray(text, start) {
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
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) return text.slice(start, i + 1); }
  }
  return '';
}
const numOrNull = v => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
// steamcommunity.com/my/games?tab=all (logado) embute `var rgGames = [...]`.
function parseSteamGamesPage(html) {
  const text = String(html || '');
  const m = text.match(/rgGames\s*=\s*\[/);
  if (!m) return [];
  const raw = extractJsonArray(text, m.index + m[0].length - 1);
  if (!raw) return [];
  let list; try { list = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const byId = new Map();
  for (const g of list) {
    if (!g || typeof g !== 'object') continue;
    const appid = String(g.appid ?? g.appId ?? g.id ?? '').trim();
    if (!/^\d+$/.test(appid)) continue;
    const ach = (g.achievements && typeof g.achievements === 'object') ? g.achievements : {};
    const entry = {
      appid,
      name: String(g.name || ''),
      playtimeMinutes: numOrNull(g.playtime_forever ?? g.playtimeForever
        ?? g.playtime_minutes ?? g.playtimeMinutes ?? g.playtime) ?? 0,
      lastPlayedUnix: numOrNull(g.rtime_last_played ?? g.last_played
        ?? g.lastPlayed ?? g.lastPlayedUnix ?? g.rtimeLastPlayed) || null,
      achievementsUnlocked: numOrNull(ach.unlocked ?? ach.achieved ?? ach.unlocked_count
        ?? ach.current ?? g.achievements_unlocked ?? g.unlocked_achievements
        ?? g.achievementsUnlocked ?? g.achievement_unlocked_count),
      achievementsTotal: numOrNull(ach.total ?? ach.total_count ?? ach.max
        ?? g.achievements_total ?? g.total_achievements ?? g.achievementsTotal
        ?? g.achievement_total_count),
    };
    const prev = byId.get(appid);
    if (!prev || entry.playtimeMinutes > prev.playtimeMinutes) byId.set(appid, entry);
  }
  return [...byId.values()];
}
// Monta jogos da conta Steam a partir de appids (dynamicstore) + metadados
// conhecidos (página de jogos / busca de nome). Mesmo formato de
// parseOwnedGames, + achievementsUnlocked/Total (null se desconhecido) e
// accountPlaytimeMinutes null quando o tempo é desconhecido (≠ 0 jogado).
// Sem nome conhecido o jogo é OMITIDO por padrão (o main busca o nome antes
// de montar); só entra como `Jogo <appid>` se meta.includeUnnamed (por jogo)
// ou metaByAppid.includeUnnamed (geral) estiver ligado.
function steamAccountGames(appids, metaByAppid = {}) {
  const metaOf = id => (metaByAppid instanceof Map ? metaByAppid.get(id) : metaByAppid[id]) || {};
  const includeUnnamedAll = !(metaByAppid instanceof Map) && Boolean(metaByAppid.includeUnnamed);
  const seen = new Set(), out = [];
  for (const v of appids || []) {
    const appid = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(appid) || seen.has(appid)) continue;
    seen.add(appid);
    const meta = metaOf(appid);
    const name = String(meta.name || '').trim()
      || ((meta.includeUnnamed || includeUnnamedAll) ? `Jogo ${appid}` : '');
    if (!name || isSteamTool(appid, name)) continue;
    const type = String(meta.type || '').toLowerCase();
    out.push({
      id: `steam:${appid}`, source: 'steam', appid, name,
      // DLC da conta (rgOwnedApps inclui DLC): marcado aqui, agrupado
      // fora da grade por groupDlcs (library.js) no main.
      type, isDlc: meta.isDlc === true || type === 'dlc',
      parentAppid: String(meta.parentAppid || meta.fullgameAppid || ''),
      parentName: String(meta.parentName || ''),
      installed: false, installLocation: '', executable: '',
      launchUri: `steam://rungameid/${appid}`,
      accountPlaytimeMinutes: numOrNull(meta.playtimeMinutes ?? meta.accountPlaytimeMinutes),
      lastPlayedUnix: numOrNull(meta.lastPlayedUnix ?? meta.rtime_last_played) || null,
      achievementsUnlocked: numOrNull(meta.achievementsUnlocked),
      achievementsTotal: numOrNull(meta.achievementsTotal),
      sizeBytes: null,
      ...steamCoverUrls(appid, { tinyImage: meta.tinyImage, headerImage: meta.headerImage || meta.header,
        capsuleImage: meta.capsuleImage, capsuleImageV5: meta.capsuleImageV5, iconUrl: meta.iconUrl }),
    });
  }
  return out;
}
function decodeHtml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}
const stripTags = s => decodeHtml(String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' '))
  .replace(/\s+/g, ' ').trim();
// Data de desbloqueio da página de conquistas: "Unlocked 12 Jan, 2024 @
// 3:45pm", "Unlocked Jan 12, 2024 @ 3:45pm" ou pt "Desbloqueado em 12 de
// jan. de 2024 às 15:45". Devolve segundos Unix ou null.
const PT_MONTHS = { jan: 'Jan', fev: 'Feb', mar: 'Mar', abr: 'Apr', mai: 'May',
  jun: 'Jun', jul: 'Jul', ago: 'Aug', set: 'Sep', out: 'Oct', nov: 'Nov', dez: 'Dec' };
function parseUnlockDate(text) {
  let s = stripTags(text)
    .replace(/^(unlocked|desbloquead[oa](\s+em)?)\s*:?\s*/i, '')
    .replace(/\s*@\s*/g, ' ').replace(/\s+às\s+/i, ' ')
    .replace(/(\d)(am|pm)\b/gi, '$1 $2');
  s = s.replace(/(\d{1,2})\s+de\s+([a-zç]{3,})\.?\s+de\s+(\d{4})/i,
    (_, d, mon, y) => `${d} ${PT_MONTHS[mon.slice(0, 3).toLowerCase()] || mon} ${y}`);
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : Math.floor(t / 1000);
}
// Página de conquistas da comunidade: linhas .achieveRow com
// .achieveTxtHolder (h3 nome, h5 descrição), img de ícone e, quando
// desbloqueada, .achieveUnlockTime. Ícone travado vem na versão _gray;
// icon/iconGray são derivados um do outro por esse sufixo quando presente.
// Tolerante a aspas simples, ordem de atributos e JSON embutido
// (rgAchievements) de variantes da página.
function achievementFromParts({ name, description, src, achieved, unlockTime }) {
  const gray = /_gray(\.[a-z0-9]+)(\?.*)?$/i.test(src || '');
  return {
    name, description: description || '', achieved: Boolean(achieved),
    unlockTime: achieved ? (unlockTime || null) : null,
    icon: src && !gray ? src : (gray ? src.replace(/_gray(\.[a-z0-9]+)(\?.*)?$/i, '$1$2') : ''),
    iconGray: gray ? src : (src && !achieved ? src : ''),
  };
}
function parseSteamAchievementsPage(html) {
  const text = String(html || '');
  const rowRe = /<div[^>]*class\s*=\s*["'][^"']*\bachieveRow\b[^"']*["'][^>]*>/gi;
  const starts = [];
  let m;
  while ((m = rowRe.exec(text))) starts.push({ index: m.index, tag: m[0] });
  const out = [];
  for (let i = 0; i < starts.length; i++) {
    const chunk = text.slice(starts[i].index,
      i + 1 < starts.length ? starts[i + 1].index : undefined);
    const name = stripTags((chunk.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1])
      || stripTags((chunk.match(/achieveTxt[^>]*>[\s\S]*?<[^>]+>([\s\S]*?)<\//i) || [])[1]);
    if (!name) continue;
    const description = stripTags((chunk.match(/<h5[^>]*>([\s\S]*?)<\/h5>/i) || [])[1]);
    const img = chunk.match(/<img[^>]*\bsrc\s*=\s*["']([^"']+)["']/i);
    const src = img ? decodeHtml(img[1]) : '';
    const unlockText = (chunk.match(/achieveUnlockTime[^>]*>([\s\S]*?)<\/div>/i) || [])[1] || '';
    const unlockTime = unlockText ? parseUnlockDate(unlockText) : null;
    const achieved = Boolean(unlockText.trim())
      || /\b(unlocked|achieved)\b/i.test(starts[i].tag)
      || /achieveUnlockTime/i.test(chunk);
    out.push(achievementFromParts({ name, description, src, achieved, unlockTime }));
  }
  if (out.length) return out;
  // Variante com JSON embutido: var rgAchievements = [...] / g_rgAchievements.
  const jm = text.match(/(?:rgAchievements|g_rgAchievements|achievementsData)\s*=\s*\[/);
  if (jm) {
    const raw = extractJsonArray(text, jm.index + jm[0].length - 1);
    let list = null;
    try { list = JSON.parse(raw); } catch { list = null; }
    if (Array.isArray(list)) {
      return list.filter(a => a && (a.name || a.displayName || a.title)).map(a =>
        achievementFromParts({
          name: String(a.displayName || a.name || a.title),
          description: String(a.description || a.desc || ''),
          src: String(a.icon || a.iconUrl || a.icongray || ''),
          achieved: Boolean(a.achieved ?? a.unlocked ?? a.earned
            ?? (Number(a.unlockTime || a.unlock_time) > 0)),
          unlockTime: numOrNull(a.unlockTime ?? a.unlock_time ?? a.earned_time),
        }));
    }
  }
  return out;
}
// Resumo "X of Y achievements earned" / "X de Y conquistas" do topo da
// página (alimenta o card mesmo sem lista detalhada).
function parseSteamAchievementsSummary(html) {
  const text = stripTags(html);
  const m = text.match(/(\d+)\s+of\s+(\d+)\s+achievements?\s+earned/i)
    || text.match(/(\d+)\s+de\s+(\d+)\s+conquistas/i)
    || text.match(/(?:achievements?|conquistas)\s*(?:progress|progresso)?\s*[:\-]?\s*(\d+)\s*\/\s*(\d+)/i);
  if (!m) return null;
  const unlocked = Number(m[1]), total = Number(m[2]);
  return total > 0 && unlocked <= total ? { unlocked, total } : null;
}
const STEAM_ACH_ERRORS = {
  'login-required': 'A Steam Community pediu login de novo (a sessão da loja e a da Community são separadas). Clique em Conectar Steam e entre na página oficial — nunca pedimos sua senha no app.',
  'private-profile': 'Seu perfil da Steam está privado, então as conquistas não aparecem sem login na Community. Conecte a Steam de novo ou deixe o perfil público.',
  'no-achievements': 'Este jogo não tem conquistas na Steam.',
  'not-found': 'A Steam não achou a página de conquistas deste jogo (ele pode não ter conquistas).',
  'parse-failed': 'A página de conquistas da Steam veio num formato que não consegui ler. Atualize a biblioteca e tente de novo.',
};
// Resultado completo p/ a UI: lista/resumo OU erro claro com código —
// nunca "—" mudo. Diagnóstico do bug v0.4.4: biblioteca vinha da loja
// (dynamicstore, logado) mas conquistas são da Community, cuja sessão
// pode não existir na mesma partição; a página então é login/privado.
function parseSteamAchievementsResult(html, opts = {}) {
  const text = String(html || '');
  const finalUrl = String(opts.finalUrl || opts.url || '');
  const status = Number(opts.status || 0);
  const fail = code => ({ list: [], unlocked: null, total: null,
    summaryOnly: false, errorCode: code, error: STEAM_ACH_ERRORS[code] || code });
  if (status === 404) return fail('not-found');
  if (status === 401 || status === 403) return fail('login-required');
  const isLogin = /\/login(\/|$|\?)/.test(finalUrl)
    || (/id\s*=\s*["']loginForm["']|sign in to steam|entrar na steam/i.test(text)
      && !/achieveRow/.test(text));
  if (isLogin) return fail('login-required');
  if (/this profile is private|este perfil é privado|profile is private|perfil privado/i.test(text)
    && !/achieveRow/.test(text)) return fail('private-profile');
  const list = parseSteamAchievementsPage(text);
  const summary = parseSteamAchievementsSummary(text);
  if (list.length) {
    return { list, unlocked: list.filter(a => a.achieved).length,
      total: list.length, summaryOnly: false, errorCode: '', error: '' };
  }
  if (summary) {
    return { list: [], unlocked: summary.unlocked, total: summary.total,
      summaryOnly: true, errorCode: '', error: '' };
  }
  if (/no achievements|sem conquistas|não (tem|possui) conquistas|this game has no achievements/i.test(text)) {
    return fail('no-achievements');
  }
  if (/an error was encountered|ocorreu um erro|error processing your request/i.test(text)) {
    return fail('not-found');
  }
  return fail('parse-failed');
}
// URLs de conquistas sem chave, em ordem de tentativa. 'profile' funciona
// sem login se o perfil for público; 'my' exige sessão da Community na
// MESMA partição do login; 'defs' é só definições (sem desbloqueio).
function steamAchievementsUrls(steamId, appid) {
  const id = String(appid || '').trim();
  if (!/^\d+$/.test(id)) return [];
  const out = [];
  if (/^\d{17}$/.test(String(steamId || ''))) {
    out.push({ kind: 'profile', url: `https://steamcommunity.com/profiles/${steamId}/stats/${id}/achievements/` });
    out.push({ kind: 'profile', url: `https://steamcommunity.com/profiles/${steamId}/stats/${id}/?tab=achievements` });
  }
  out.push({ kind: 'my', url: `https://steamcommunity.com/my/stats/${id}/achievements/` });
  out.push({ kind: 'my', url: `https://steamcommunity.com/my/stats/${id}/?tab=achievements` });
  out.push({ kind: 'defs', url: `https://steamcommunity.com/stats/${id}/achievements/` });
  return out;
}
// Login oficial da Community (mesma partição do login da loja) p/ quando
// o erro for login-required: abre a página oficial, senha nunca no app.
function steamCommunityLoginUrl() {
  return 'https://steamcommunity.com/login/home/?goto=';
}
// Validade do cache de conquistas: sucesso vale 6h; erro vale 15min
// (tenta de novo logo, sem martelar a Steam a cada clique).
function achievementsCacheState(entry, now = Date.now(), opts = {}) {
  if (!entry) return { fresh: false, stale: true, ageMs: null, reason: 'sem-cache' };
  const at = entry.at ? new Date(entry.at).getTime() : (entry.atMs || 0);
  if (!at || Number.isNaN(at)) return { fresh: false, stale: true, ageMs: null, reason: 'sem-data' };
  const ageMs = Math.max(0, now - at);
  const ttl = entry.error ? (opts.errorTtlMs || 15 * 60 * 1000)
    : (opts.ttlMs || 6 * 3600 * 1000);
  return { fresh: ageMs < ttl, stale: ageMs >= ttl, ageMs,
    reason: ageMs < ttl ? 'cache-valido' : 'cache-vencido' };
}
// steamcommunity.com/profiles/<id>/?xml=1
function parseSteamProfileXml(xml) {
  const text = String(xml || '');
  const pick = tag => {
    const mm = text.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
    return mm ? stripTags(mm[1]) : '';
  };
  const steamId = pick('steamID64');
  if (!/^\d{17}$/.test(steamId)) return null;
  return {
    steamId,
    personaName: pick('steamID'),
    avatar: pick('avatarFull') || pick('avatarMedium') || pick('avatarIcon'),
  };
}

// ---------- Epic (fluxo público do launcher, usado por Legendary/Heroic) ----------
const EPIC_CLIENT_ID = '34a02cf8f4414e29b15921876da36f9a';
const EPIC_CLIENT_SECRET = 'daafbccc737745039dffe53d94fc76cf'; // público, do próprio launcher Epic
const EPIC_UA = 'UELauncher/11.0.1-14907503+++Portal+Release-Live Windows/10.0.19041.1.256.64bit';
const EPIC_TOKEN_URL = 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
function epicLoginUrl() {
  const redirect = `https://www.epicgames.com/id/api/redirect?clientId=${EPIC_CLIENT_ID}&responseType=code`;
  return `https://www.epicgames.com/id/login?redirectUrl=${encodeURIComponent(redirect)}`;
}
// Código vem no JSON da página /id/api/redirect ou em ?code=/authorizationCode=.
function extractEpicCode(text) {
  const s = String(text || '');
  try { const j = JSON.parse(s); if (j.authorizationCode) return String(j.authorizationCode); } catch {}
  const m = s.match(/authorizationCode["'\s:=]+([A-Za-z0-9._-]+)/) || s.match(/[?&]code=([A-Za-z0-9._-]+)/);
  return m ? m[1] : '';
}
function parseEpicToken(json, now = Date.now()) {
  if (!json || !json.access_token || !json.account_id) return null;
  return {
    accessToken: json.access_token, refreshToken: json.refresh_token || '',
    accountId: String(json.account_id), displayName: String(json.displayName || ''),
    expiresAt: json.expires_at ? Date.parse(json.expires_at) : now + (Number(json.expires_in || 3600) * 1000),
  };
}
function parseEpicEntitlements(json) {
  const list = Array.isArray(json) ? json : (json && json.entitlements) || [];
  return list.filter(e => e && e.catalogItemId && e.namespace && e.namespace !== 'ue'
    && (!e.entitlementType || /^(EXECUTABLE|DLC)$/i.test(e.entitlementType))).map(e => ({
    namespace: String(e.namespace), catalogItemId: String(e.catalogItemId),
    appName: String(e.appName || ''), entitlementName: String(e.entitlementName || ''),
    entitlementType: String(e.entitlementType || ''),
    isDlc: /^DLC$/i.test(String(e.entitlementType || '')),
  }));
}
function pickImage(images, types) {
  for (const t of types) {
    const img = (images || []).find(i => i && i.type === t && i.url);
    if (img) return img.url;
  }
  return '';
}
// Catálogo bulk: { catalogItemId: item } -> metadados enxutos p/ cache.
function parseEpicCatalog(json) {
  const out = {};
  for (const [id, item] of Object.entries(json || {})) {
    if (!item || typeof item !== 'object') continue;
    const cats = (item.categories || []).map(c => String(c.path || ''));
    const isDlc = cats.some(c => /^(addons|dlc)/.test(c));
    const isGame = !isDlc && (!cats.length || cats.some(c => c.startsWith('games')));
    const rel = (item.releaseInfo || []).find(r => (r.platform || []).includes('Windows'))
      || (item.releaseInfo || [])[0] || {};
    const mainGame = item.mainGameItem && typeof item.mainGameItem === 'object'
      ? item.mainGameItem : {};
    out[id] = {
      name: String(item.title || ''), namespace: String(item.namespace || ''),
      appName: String(rel.appId || ''), isGame, isDlc,
      type: isDlc ? 'dlc' : '',
      parentCatalogItemId: String(mainGame.id || ''),
      parentNamespace: String(mainGame.namespace || ''),
      icon: pickImage(item.keyImages, ['Thumbnail', 'DieselGameBoxTall', 'OfferImageTall']),
      cover: pickImage(item.keyImages, ['DieselGameBoxTall', 'OfferImageTall', 'Thumbnail']),
      header: pickImage(item.keyImages, ['DieselGameBox', 'OfferImageWide', 'Featured']),
      hero: pickImage(item.keyImages, ['DieselStoreFrontWide', 'OfferImageWide', 'DieselGameBox', 'Featured']),
      logo: pickImage(item.keyImages, ['DieselGameBoxLogo', 'ProductLogo']),
    };
  }
  return out;
}
function epicAccountGames(entitlements, catalog) {
  const byKey = new Map();
  for (const e of entitlements) {
    const meta = catalog[e.catalogItemId];
    const isDlc = Boolean(e.isDlc || (meta && meta.isDlc));
    // Não-jogo que não é DLC (asset etc.) continua fora; DLC entra
    // marcado p/ groupDlcs tirar da grade e anexar ao base.
    if (meta && !meta.isGame && !isDlc) continue;
    const appName = (meta && meta.appName) || e.appName;
    const name = (meta && meta.name) || prettifyAppName(e.entitlementName || appName);
    if (!name || !appName) continue;
    const id = `epic:${appName}`;
    if (byKey.has(id)) continue;
    byKey.set(id, {
      id, source: 'epic', appid: appName, name, installed: false,
      type: isDlc ? 'dlc' : '', isDlc,
      parentAppid: '', parentCatalogItemId: (meta && meta.parentCatalogItemId) || '',
      namespace: e.namespace, catalogItemId: e.catalogItemId,
      installLocation: '', executable: '', launchUri: '', accountPlaytimeMinutes: null,
      lastPlayedUnix: null, sizeBytes: null,
      cover: (meta && meta.cover) || '', header: (meta && meta.header) || '',
      hero: (meta && meta.hero) || '', capsule: (meta && meta.header) || '',
      logo: (meta && meta.logo) || '', icon: (meta && meta.icon) || '',
      coverCandidates: meta && meta.cover ? [meta.cover] : [],
      heroCandidates: meta && meta.hero ? [meta.hero] : [],
      headerCandidates: meta && meta.header ? [meta.header] : [],
      logoCandidates: meta && meta.logo ? [meta.logo] : [],
      iconCandidates: meta && meta.icon ? [meta.icon] : [],
    });
  }
  return [...byKey.values()];
}
module.exports = {
  parseLoginUsers, steamOpenIdUrl, STEAM_RETURN, steamIdFromClaimedId, parseOpenIdReturn,
  parseOwnedGames, parsePlayerSummary,
  parseDynamicStoreUserdata, parseSteamGamesPage, steamAccountGames,
  parseSteamAchievementsPage, parseSteamAchievementsSummary,
  parseSteamAchievementsResult, steamAchievementsUrls,
  steamCommunityLoginUrl, achievementsCacheState, parseSteamProfileXml,
  EPIC_CLIENT_ID, EPIC_CLIENT_SECRET, EPIC_UA, EPIC_TOKEN_URL, epicLoginUrl,
  extractEpicCode, parseEpicToken, parseEpicEntitlements, parseEpicCatalog, epicAccountGames,
};
