// Contas Steam/Epic: parsers puros (sem rede/Electron) p/ testar com fixtures.
const { parseKeyValues } = require('./keyvalues');
const { steamCoverUrls, isSteamTool, isUselessSteamName, prettifyAppName,
  parseSteamAppDetails } = require('./games');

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
function steamProvisionalName(appid) {
  return `Jogo Steam ${String(appid || '').trim()}`;
}
function parseOwnedGames(json) {
  const list = (json && json.response && json.response.games) || [];
  const seen = new Set(), out = [];
  for (const g of list) {
    const appid = String((g && g.appid) ?? '').trim();
    if (!/^\d+$/.test(appid) || seen.has(appid)) continue;
    seen.add(appid);
    const realName = String(g.name || '').trim();
    const namePending = !realName || isUselessSteamName(realName, appid);
    const name = namePending ? steamProvisionalName(appid) : realName;
    if (isSteamTool(appid, name)) continue;
    const type = String(g.type || '').toLowerCase();
    out.push({
      id: `steam:${appid}`, accountKey: `steam:${appid}`,
      source: 'steam', appid, name, namePending, typePending: !type,
      type, isDlc: type === 'dlc',
      parentAppid: String(g.parentAppid || g.fullgameAppid || ''),
      installed: false, installLocation: '', executable: '',
      launchUri: `steam://rungameid/${appid}`,
      accountPlaytimeMinutes: Number(g.playtime_forever || 0),
      lastPlayedUnix: Number(g.rtime_last_played || 0) || null,
      sizeBytes: null, ...steamCoverUrls(appid),
    });
  }
  return out;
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
// conhecidos (página de jogos / appdetails / cache). Mesmo formato de
// parseOwnedGames, + achievementsUnlocked/Total (null se desconhecido) e
// accountPlaytimeMinutes null quando o tempo é desconhecido (≠ 0 jogado).
//
// v0.4.8 (feedback: "cada sync adiciona mais jogos"): appid sem nome NÃO
// some mais — entra já no primeiro sync com nome provisório honesto
// (`Jogo Steam <appid>`, namePending=true) e o nome real só troca o
// rótulo do MESMO id quando o appdetails chega. Antes, o teto de 80
// appdetails/sync + omissão dos sem-nome fazia a biblioteca crescer a
// cada sync manual, com cara de duplicação. Para omitir os provisórios
// (comportamento antigo), passe { includeUnnamed: false } ou
// meta.includeUnnamed === false por jogo. Saída ordenada de forma
// determinística (DLC por último, nome, appid): o mesmo sync repetido
// produz exatamente o mesmo conjunto, na mesma ordem.
function steamAccountGames(appids, metaByAppid = {}, opts = {}) {
  const metaOf = id => (metaByAppid instanceof Map ? metaByAppid.get(id) : metaByAppid[id]) || {};
  const includeUnnamed = opts.includeUnnamed !== undefined
    ? Boolean(opts.includeUnnamed)
    : !(metaByAppid instanceof Map) && metaByAppid.includeUnnamed !== false;
  const seen = new Set(), out = [];
  for (const v of appids || []) {
    const appid = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(appid) || seen.has(appid)) continue;
    seen.add(appid);
    const meta = metaOf(appid);
    const realName = String(meta.name || '').trim();
    const namePending = !realName || isUselessSteamName(realName, appid);
    if (namePending && (meta.includeUnnamed === false || !includeUnnamed)) continue;
    const name = namePending ? steamProvisionalName(appid) : realName;
    if (isSteamTool(appid, name)) continue;
    const type = String(meta.type || '').toLowerCase();
    out.push({
      id: `steam:${appid}`, accountKey: `steam:${appid}`,
      source: 'steam', appid, name, namePending, typePending: !type,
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
  return out.sort((a, b) => (Number(a.isDlc) - Number(b.isDlc))
    || a.name.localeCompare(b.name, 'pt-BR')
    || (Number(a.appid) - Number(b.appid)));
}
// Planejador puro dos metadados que faltam (nome/tipo) p/ o main buscar
// appdetails em background ATÉ COMPLETAR, sem teto que exija vários
// syncs manuais. Devolve lotes na ordem de busca e a concorrência
// sugerida; quem falhou há pouco vai para `deferred` (com retryAt) e
// NÃO consome vaga de lote — era isso que travava o progresso: o main
// fatiava os 80 primeiros (incluindo os em failedAt) e os appids do
// fim da lista nunca eram alcançados.
// metaByAppid: { [appid]: { name, type, failedAt, notFound, playtimeMinutes } }
// opts: { now, batchSize=25, concurrency=6, failureTtlMs=7d,
//         notFoundRetryMs=30d, maxBatches=Infinity }
function planSteamMetadata(appids, metaByAppid = {}, opts = {}) {
  const now = Number(opts.now ?? Date.now());
  const batchSize = Math.max(1, Number(opts.batchSize || 25));
  const concurrency = Math.max(1, Math.min(12, Number(opts.concurrency || 6)));
  const failureTtlMs = Number(opts.failureTtlMs ?? 7 * 24 * 3600 * 1000);
  const notFoundRetryMs = Number(opts.notFoundRetryMs ?? 30 * 24 * 3600 * 1000);
  const metaOf = id => (metaByAppid instanceof Map ? metaByAppid.get(id) : metaByAppid[id]) || {};
  const seen = new Set(), pending = [], deferred = [];
  let total = 0, complete = 0;
  for (const v of appids || []) {
    const appid = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(appid) || seen.has(appid)) continue;
    seen.add(appid);
    const meta = metaOf(appid);
    if (isSteamTool(appid, meta.name)) continue; // ferramenta não precisa de nome
    total += 1;
    const reasons = [];
    if (!String(meta.name || '').trim() || isUselessSteamName(meta.name, appid)) reasons.push('name');
    if (!String(meta.type || '').trim()) reasons.push('type');
    if (!reasons.length) { complete += 1; continue; }
    const failedAt = Number(meta.failedAt || 0);
    const ttl = meta.notFound ? notFoundRetryMs : failureTtlMs;
    if (failedAt && now - failedAt < ttl) {
      deferred.push({ appid, reasons, retryAt: failedAt + ttl,
        notFound: Boolean(meta.notFound) });
      continue;
    }
    pending.push({ appid, reasons,
      playtimeMinutes: numOrNull(meta.playtimeMinutes ?? meta.accountPlaytimeMinutes) ?? 0 });
  }
  // Quem não tem nome primeiro (é o que o usuário vê faltando), depois
  // mais jogados, depois appid — ordem estável entre syncs.
  pending.sort((a, b) => (Number(b.reasons.includes('name')) - Number(a.reasons.includes('name')))
    || (b.playtimeMinutes - a.playtimeMinutes)
    || (Number(a.appid) - Number(b.appid)));
  deferred.sort((a, b) => a.retryAt - b.retryAt || Number(a.appid) - Number(b.appid));
  const maxBatches = opts.maxBatches === undefined ? Infinity : Math.max(0, Number(opts.maxBatches));
  const batches = [];
  for (let i = 0; i < pending.length && batches.length < maxBatches; i += batchSize) {
    batches.push(pending.slice(i, i + batchSize).map(p => p.appid));
  }
  return {
    total, complete, pending, deferred, batches, batchSize, concurrency,
    // done = nada a buscar agora (deferred pode voltar depois do retryAt).
    done: pending.length === 0,
    remaining: pending.length,
    nextRetryAt: deferred.length ? deferred[0].retryAt : null,
  };
}
// appdetails (JSON cru) -> meta p/ cache do main (store.steamMeta).
// success:false (removido da loja/região/privado) vira notFound com
// failedAt: o planejador só retenta depois de notFoundRetryMs, e o
// jogo fica com o nome provisório honesto em vez de sumir. JSON
// malformado/sem o appid = falha transitória (failedAt comum).
function steamMetaFromAppDetails(appid, json, now = Date.now()) {
  const id = String(appid || '').trim();
  if (!/^\d+$/.test(id)) return null;
  const details = parseSteamAppDetails(json, id);
  if (details && details.name) {
    return { appid: id, name: details.name, type: details.type || '',
      isDlc: Boolean(details.isDlc), parentAppid: details.parentAppid || '',
      parentName: details.parentName || '',
      header: details.headerImage || '', headerImage: details.headerImage || '',
      capsuleImage: details.capsuleImage || '',
      capsuleImageV5: details.capsuleImageV5 || '',
      iconUrl: details.iconUrl || '', at: now, failedAt: 0, notFound: false };
  }
  const node = json && typeof json === 'object' ? (json[id] || json[Number(id)]) : null;
  if (node && node.success === false) {
    return { appid: id, name: '', type: '', failedAt: now, notFound: true };
  }
  return { appid: id, name: '', type: '', failedAt: now, notFound: false };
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
  const expiresAt = json.expires_at ? Date.parse(json.expires_at) : NaN;
  const refreshExpiresAt = json.refresh_expires_at
    ? Date.parse(json.refresh_expires_at) : NaN;
  return {
    accessToken: String(json.access_token),
    refreshToken: String(json.refresh_token || ''),
    accountId: String(json.account_id),
    displayName: String(json.displayName || ''),
    expiresAt: Number.isNaN(expiresAt)
      ? now + (Number(json.expires_in || 3600) * 1000) : expiresAt,
    refreshExpiresAt: Number.isNaN(refreshExpiresAt)
      ? (Number(json.refresh_expires_in) > 0
        ? now + Number(json.refresh_expires_in) * 1000 : null)
      : refreshExpiresAt,
  };
}
// Estado do token salvo, p/ o main decidir refresh sem adivinhar.
// expiresAt ausente/inválido = tratar como vencido (refresh), nunca
// como válido para sempre.
function epicTokenState(token, now = Date.now(), opts = {}) {
  const skewMs = Number(opts.skewMs ?? 60000);
  if (!token || !token.accessToken) {
    return { valid: false, needsRefresh: false, hasRefreshToken: false,
      expiresInMs: null, reason: 'sem-token' };
  }
  const expiresAt = Number(token.expiresAt || 0);
  const expiresInMs = expiresAt ? expiresAt - now : null;
  const hasRefreshToken = Boolean(token.refreshToken);
  const refreshExpired = Boolean(token.refreshExpiresAt)
    && Number(token.refreshExpiresAt) <= now;
  const valid = Boolean(expiresAt) && expiresInMs > skewMs;
  return { valid, needsRefresh: !valid && hasRefreshToken && !refreshExpired,
    hasRefreshToken, refreshExpired, expiresInMs,
    reason: valid ? 'valido' : refreshExpired ? 'refresh-vencido'
      : hasRefreshToken ? 'access-vencido' : 'sem-refresh' };
}
// Mescla o token renovado com o anterior. BUG corrigido (v0.4.8): a
// resposta de refresh pode omitir refresh_token/displayName; salvar o
// token novo cru apagava o refresh salvo e o sync seguinte morria como
// "sessão expirada" para sempre. Aqui, campo vazio do novo herda o
// anterior; accountId divergente invalida (não mistura contas).
function mergeEpicToken(previous, fresh) {
  if (!fresh || !fresh.accessToken || !fresh.accountId) return null;
  if (!previous) return { ...fresh };
  if (previous.accountId && String(previous.accountId) !== String(fresh.accountId)) {
    return null;
  }
  return {
    ...previous, ...fresh,
    refreshToken: fresh.refreshToken || previous.refreshToken || '',
    displayName: fresh.displayName || previous.displayName || '',
    refreshExpiresAt: fresh.refreshExpiresAt ?? previous.refreshExpiresAt ?? null,
  };
}
// Chave estável de um entitlement/jogo Epic. namespace+catalogItemId é
// a identidade de verdade; appName é apelido (pode faltar ou mudar de
// caixa) e só entra como reserva.
function epicEntitlementKey(e) {
  const ns = String((e && e.namespace) || '').trim();
  const cat = String((e && e.catalogItemId) || '').trim();
  if (ns && cat) return `epic:${ns}:${cat}`;
  if (cat) return `epic:catalog:${cat}`;
  const app = String((e && e.appName) || '').trim().toLowerCase();
  return app ? `epic:app:${app}` : '';
}
const EPIC_OTHER_PLATFORM = /^(mac|macos|osx|linux|android|ios|ps4|ps5|playstation|xbox|switch|nintendo)/i;
// Parse defensivo de uma página de entitlements. Aceita array cru ou
// envelope { entitlements: [...] } / { data: [...] }. Filtra: asset
// Unreal (namespace ue), consumível/moeda, inativo/revogado, outra
// plataforma explícita. DLC/addon entra marcado (groupDlcs agrupa).
// Sem catalogItemId mas com appName (ou vice-versa) entra incompleto
// em vez de sumir e reaparecer no sync seguinte. Dedupe pela chave
// estável dentro da página (repetição entre páginas é do paginador).
function parseEpicEntitlements(json) {
  const list = Array.isArray(json) ? json
    : (json && Array.isArray(json.entitlements)) ? json.entitlements
    : (json && Array.isArray(json.data)) ? json.data : [];
  const byKey = new Map();
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const namespace = String(e.namespace || '').trim();
    const catalogItemId = String(e.catalogItemId || '').trim();
    const appName = String(e.appName || '').trim();
    if (namespace === 'ue') continue; // asset do Unreal, não jogo
    if (!catalogItemId && !appName) continue; // sem identidade nenhuma
    const type = String(e.entitlementType || '').trim().toUpperCase();
    const isDlc = type === 'DLC' || type === 'ADDON';
    if (type && !isDlc && type !== 'EXECUTABLE') continue; // consumível etc.
    if (e.consumable === true && !isDlc) continue;
    if (e.active === false) continue;
    const status = String(e.status || '').trim().toUpperCase();
    if (status && status !== 'ACTIVE') continue;
    if (EPIC_OTHER_PLATFORM.test(String(e.platformType || e.platform || ''))) continue;
    const entry = {
      namespace, catalogItemId, appName,
      entitlementName: String(e.entitlementName || ''),
      entitlementType: type, isDlc,
      incomplete: !namespace || !catalogItemId,
    };
    entry.accountKey = epicEntitlementKey(entry);
    const prev = byKey.get(entry.accountKey);
    if (prev) {
      // Repetido: completa campos vazios; marca de DLC vence.
      for (const f of ['namespace', 'catalogItemId', 'appName', 'entitlementName']) {
        if (!prev[f] && entry[f]) prev[f] = entry[f];
      }
      prev.isDlc = prev.isDlc || entry.isDlc;
      prev.incomplete = !prev.namespace || !prev.catalogItemId;
      continue;
    }
    byKey.set(entry.accountKey, entry);
  }
  return [...byKey.values()];
}
// Uma página crua -> { entitlements, rawCount, total }. rawCount é o
// tamanho ANTES de filtrar (é ele que anda o start); total vem do
// envelope quando a API o informa (null quando não informa).
function parseEpicEntitlementsPage(json) {
  const list = Array.isArray(json) ? json
    : (json && Array.isArray(json.entitlements)) ? json.entitlements
    : (json && Array.isArray(json.data)) ? json.data : null;
  if (!list) return { entitlements: [], rawCount: 0, total: null, malformed: true };
  const totalRaw = json && !Array.isArray(json)
    ? (json.total ?? json.totalCount ?? json.count ?? json.totalEntitlements) : null;
  const total = totalRaw == null || Number.isNaN(Number(totalRaw))
    ? null : Number(totalRaw);
  return { entitlements: parseEpicEntitlements(list),
    rawCount: list.length, total, malformed: false };
}
function epicEntitlementsUrl(accountId, { start = 0, count = 1000 } = {}) {
  return 'https://entitlement-public-service-prod08.ol.epicgames.com'
    + `/entitlement/api/account/${encodeURIComponent(accountId)}`
    + `/entitlements?start=${Math.max(0, Number(start) || 0)}`
    + `&count=${Math.max(1, Number(count) || 1000)}`;
}
// Paginador de entitlements até o fim de verdade. O loop antigo do
// main (`count=5000`, parar quando a página viesse menor que o pedido)
// perdia o resto da biblioteca se o servidor limitasse a página a
// menos que o pedido, e parava na 1ª página se a resposta viesse em
// envelope. Aqui: anda pelo rawCount, respeita total quando existe,
// sonda mais uma página quando o total é desconhecido (página vazia
// ou só repetidos = fim), dedupe por chave estável e trava se o
// servidor ignorar o start (página só de repetidos) ou no teto de
// páginas — nunca loop infinito, nunca página perdida em silêncio
// (stats.truncated/stalled contam o que houve).
// Uso no main:
//   const pager = A.createEpicEntitlementsPager({ pageSize: 1000 });
//   let req; while ((req = pager.nextRequest())) {
//     const { ok, status, json } = await fetchJson(
//       A.epicEntitlementsUrl(tok.accountId, req), { headers });
//     if (!ok) throw ...; pager.acceptPage(json);
//   }
//   const ents = pager.entitlements();
function createEpicEntitlementsPager(opts = {}) {
  const pageSize = Math.max(1, Number(opts.pageSize || opts.count || 1000));
  const maxPages = Math.max(1, Number(opts.maxPages || 200));
  const byKey = new Map();
  let start = 0, pages = 0, fetchedRaw = 0, total = null;
  let done = false, stalled = false, truncated = false, malformedPages = 0;
  let lastSignature = '';
  return {
    nextRequest() {
      if (done) return null;
      if (pages >= maxPages) { done = true; truncated = true; return null; }
      return { start, count: pageSize };
    },
    acceptPage(json) {
      const page = parseEpicEntitlementsPage(json);
      pages += 1;
      if (page.malformed) malformedPages += 1;
      if (page.total != null) total = page.total;
      let added = 0;
      for (const e of page.entitlements) {
        if (!byKey.has(e.accountKey)) { byKey.set(e.accountKey, e); added += 1; }
      }
      fetchedRaw += page.rawCount;
      const prevStart = start;
      start += page.rawCount;
      // Assinatura barata da página crua: página idêntica à anterior
      // (mesmo que toda filtrada, ex.: só consumíveis) = start ignorado.
      const rawList = Array.isArray(json) ? json
        : (json && (json.entitlements || json.data)) || [];
      const sigOf = e => (e && (e.catalogItemId || e.appName || e.entitlementName)) || '';
      const signature = page.rawCount
        ? `${page.rawCount}:${sigOf(rawList[0])}:${sigOf(rawList[rawList.length - 1])}`
        : '';
      const repeatedPage = Boolean(signature) && signature === lastSignature;
      lastSignature = signature;
      if (page.rawCount === 0) done = true;
      else if (total != null && (start >= total || fetchedRaw >= total)) done = true;
      else if (repeatedPage && added === 0) {
        done = true; stalled = true;
      } else if (added === 0 && page.entitlements.length > 0 && pages > 1) {
        // Servidor ignorando start / repetindo a mesma página: parar
        // em vez de girar para sempre, mas avisar (stalled).
        done = true; stalled = true;
      } else if (page.rawCount < pageSize && total == null) {
        // Pode ser o fim OU teto do servidor menor que o pedido:
        // sonda a próxima página (start já andou pelo rawCount); se
        // vier vazia/só repetidos, o ramo acima encerra.
        done = false;
      }
      if (start === prevStart && page.rawCount > 0) { done = true; stalled = true; }
      return { added, rawCount: page.rawCount, total, done,
        unique: byKey.size, nextStart: done ? null : start };
    },
    entitlements() { return [...byKey.values()]; },
    stats() {
      return { pages, fetchedRaw, unique: byKey.size, total, done,
        stalled, truncated, malformedPages, pageSize };
    },
    get done() { return done; },
  };
}
function pickImage(images, types) {
  for (const t of types) {
    const img = (images || []).find(i => i && i.type === t && i.url);
    if (img) return img.url;
  }
  return '';
}
// Catálogo bulk: { catalogItemId: item } -> metadados enxutos p/ cache.
// platforms/windows: releaseInfo sem Windows = jogo de outra
// plataforma (filtrado em epicAccountGames); releaseInfo ausente =
// desconhecido (windows null, não filtra — DLC costuma não trazer).
function parseEpicCatalog(json) {
  const out = {};
  for (const [id, item] of Object.entries(json || {})) {
    if (!item || typeof item !== 'object') continue;
    const cats = (item.categories || []).map(c => String(c.path || ''));
    const isDlc = cats.some(c => /^(addons|dlc)/.test(c));
    const isGame = !isDlc && (!cats.length || cats.some(c => c.startsWith('games')));
    const releases = Array.isArray(item.releaseInfo) ? item.releaseInfo : [];
    const platforms = [...new Set(releases.flatMap(r =>
      (Array.isArray(r.platform) ? r.platform : [r.platform])
        .map(p => String(p || '').trim()).filter(Boolean)))];
    const windowsRelease = releases.find(r =>
      (Array.isArray(r.platform) ? r.platform : [r.platform])
        .some(p => /^windows$/i.test(String(p || ''))));
    const rel = windowsRelease || {};
    const mainGame = item.mainGameItem && typeof item.mainGameItem === 'object'
      ? item.mainGameItem : {};
    out[id] = {
      name: String(item.title || ''), namespace: String(item.namespace || ''),
      // appId só da release Windows: o de outra plataforma (Mac) virava
      // id diferente do manifesto instalado e duplicava o jogo.
      appName: String(rel.appId || ''), isGame, isDlc,
      type: isDlc ? 'dlc' : '',
      platforms,
      windows: platforms.length ? Boolean(windowsRelease) : null,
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
// Quais catalogItemIds faltam no cache e em que lotes buscar (bulk).
// Id que o catálogo não devolveu continua "faltando": o main pode
// guardar um marcador { missing: true, at } no cache p/ não buscar o
// mesmo id morto a cada sync — aqui ele conta como resolvido.
function planEpicCatalog(entitlements, catalogCache = {}, opts = {}) {
  const batchSize = Math.max(1, Number(opts.batchSize || 50));
  const cache = catalogCache || {};
  const ids = [...new Set((entitlements || [])
    .map(e => String((e && e.catalogItemId) || '').trim()).filter(Boolean))];
  const missingIds = ids.filter(id => !cache[id]);
  const batches = [];
  for (let i = 0; i < missingIds.length; i += batchSize) {
    batches.push(missingIds.slice(i, i + batchSize));
  }
  return { total: ids.length, cached: ids.length - missingIds.length,
    missingIds, batches, batchSize, done: missingIds.length === 0 };
}
function epicCatalogBulkUrl(ids, opts = {}) {
  const qs = (ids || []).map(id => `id=${encodeURIComponent(id)}`).join('&');
  const country = encodeURIComponent(opts.country || 'BR');
  const locale = encodeURIComponent(opts.locale || 'pt-BR');
  return 'https://catalog-public-service-prod06.ol.epicgames.com'
    + `/catalog/api/shared/bulk/items?${qs}&country=${country}`
    + `&locale=${locale}&includeMainGameDetails=true`;
}
// Jogos da conta Epic. Identidade estável = accountKey
// (epic:<namespace>:<catalogItemId>); o id exibido continua
// epic:<appName> quando há appName (casa com o manifesto instalado,
// games.js) e cai para a accountKey quando não há — sem sumir.
// appName do entitlement vence o do catálogo (é o do manifesto; o do
// catálogo chegando depois mudava o id entre syncs e duplicava).
// Sem nome/appName ainda: entra provisório (namePending) em vez de
// aparecer só num sync futuro. Outra plataforma confirmada e
// não-jogo que não é DLC continuam fora. Ordem determinística.
function epicAccountGames(entitlements, catalog = {}) {
  const byKey = new Map(), seenApp = new Set();
  for (const e of entitlements || []) {
    if (!e) continue;
    const meta = e.catalogItemId ? catalog[e.catalogItemId] : null;
    const isDlc = Boolean(e.isDlc || (meta && meta.isDlc));
    if (meta && meta.windows === false) continue; // só Mac/Linux/etc.
    if (meta && !meta.isGame && !isDlc) continue; // asset/aplicativo
    const appName = String(e.appName || (meta && meta.appName) || '').trim();
    const accountKey = e.accountKey || epicEntitlementKey({ ...e, appName });
    if (!accountKey || byKey.has(accountKey)) continue;
    // Mesmo appName por dois entitlements (edições/namespaces): um só.
    const appKey = appName ? appName.toLowerCase() : '';
    if (appKey && seenApp.has(appKey) && !isDlc) continue;
    if (appKey && !isDlc) seenApp.add(appKey);
    const catalogName = String((meta && meta.name) || '').trim();
    const fallbackName = prettifyAppName(e.entitlementName || appName);
    const namePending = !catalogName && !fallbackName;
    const name = catalogName || fallbackName || 'Jogo da Epic (nome pendente)';
    byKey.set(accountKey, {
      id: appName ? `epic:${appName}` : accountKey,
      accountKey, source: 'epic', appid: appName, name, namePending,
      installed: false,
      type: isDlc ? 'dlc' : '', isDlc,
      parentAppid: '', parentCatalogItemId: (meta && meta.parentCatalogItemId) || '',
      parentNamespace: (meta && meta.parentNamespace) || '',
      namespace: e.namespace || (meta && meta.namespace) || '',
      catalogItemId: e.catalogItemId || '',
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
  return [...byKey.values()].sort((a, b) => (Number(a.isDlc) - Number(b.isDlc))
    || a.name.localeCompare(b.name, 'pt-BR')
    || a.accountKey.localeCompare(b.accountKey));
}
// Classificação de erro da Epic p/ o main mostrar o motivo exato em
// pt-BR (e só pedir reconexão quando a sessão morreu de verdade).
// Entrada: { status, json (corpo), error, phase: 'token'|'entitlements'|'catalog' }
function classifyEpicError(input = {}) {
  const status = Number(input.status || (input.error && input.error.status) || 0);
  const body = input.json && typeof input.json === 'object' ? input.json : {};
  const errorCode = String(body.errorCode || body.error || '');
  const phase = String(input.phase || '');
  const base = { status: status || null, errorCode, phase,
    retryable: false, needsReconnect: false };
  if (/invalid_grant|invalid_token|token.*(expired|invalid)|unauthorized/i.test(errorCode)
      || status === 401) {
    return { ...base, code: 'session-expired', needsReconnect: true,
      message: 'Sua sessão da Epic expirou. Clique em Conectar Epic e entre de novo na página oficial — sua biblioteca salva foi mantida.' };
  }
  if (status === 400 && phase === 'token') {
    return { ...base, code: 'session-expired', needsReconnect: true,
      message: 'A Epic não aceitou renovar sua sessão (ela pode ter expirado). Clique em Conectar Epic e entre de novo — sua biblioteca salva foi mantida.' };
  }
  if (status === 429) {
    return { ...base, code: 'rate-limited', retryable: true,
      message: 'A Epic pediu para esperar um pouco (muitas consultas seguidas). Sua biblioteca salva foi mantida; tente sincronizar de novo em alguns minutos.' };
  }
  if (status >= 500) {
    return { ...base, code: 'server', retryable: true,
      message: `A Epic está com problema no servidor agora (código: HTTP ${status}). Sua biblioteca salva foi mantida; tente de novo mais tarde.` };
  }
  if (status > 0) {
    return { ...base, code: 'http', retryable: status === 408 || status === 403,
      message: `A Epic respondeu HTTP ${status} ao sincronizar. Sua biblioteca salva foi mantida; tente de novo mais tarde.` };
  }
  if (input.malformed || /malformed|parse|json/i.test(String(input.error && input.error.message || ''))) {
    return { ...base, code: 'bad-response', retryable: true,
      message: 'A Epic respondeu num formato que não consegui ler. Sua biblioteca salva foi mantida; tente sincronizar de novo.' };
  }
  return { ...base, code: 'network', retryable: true,
    message: 'Sem conexão com a Epic agora. Sua biblioteca salva foi mantida. (código: rede)' };
}
// Mesmo formato p/ a Steam (sessão da loja vs rede vs HTTP).
function classifySteamError(input = {}) {
  const status = Number(input.status || (input.error && input.error.status) || 0);
  const base = { status: status || null, retryable: false, needsReconnect: false };
  if (input.loginRequired || status === 401 || status === 403) {
    return { ...base, code: 'session-expired', needsReconnect: true,
      message: 'Sessão da Steam expirou — clique em Conectar Steam para entrar de novo. Sua biblioteca salva foi mantida.' };
  }
  if (status === 429) {
    return { ...base, code: 'rate-limited', retryable: true,
      message: 'A Steam pediu para esperar um pouco (muitas consultas seguidas). Sua biblioteca salva foi mantida; tente de novo em alguns minutos.' };
  }
  if (status >= 500) {
    return { ...base, code: 'server', retryable: true,
      message: `A Steam está com problema no servidor agora (código: HTTP ${status}). Sua biblioteca salva foi mantida.` };
  }
  if (status > 0) {
    return { ...base, code: 'http', retryable: true,
      message: `A Steam respondeu HTTP ${status} ao sincronizar. Sua biblioteca salva foi mantida.` };
  }
  return { ...base, code: 'network', retryable: true,
    message: 'Sem conexão com a Steam agora. Sua biblioteca salva foi mantida. (código: rede)' };
}

// ---------- Sync idempotente (substituir o conjunto da conta) ----------
// Chave estável de um jogo de conta, venha ele do sync novo, do salvo
// em disco (versões antigas sem accountKey) ou do manifesto instalado.
function accountGameKey(game) {
  if (!game) return '';
  if (game.accountKey) return String(game.accountKey);
  const source = String(game.source || '');
  const appid = String(game.appid || '').trim();
  if (source === 'steam' || /^steam:/.test(String(game.id || ''))) {
    const id = /^\d+$/.test(appid) ? appid
      : String(game.id || '').replace(/^steam:/, '');
    return /^\d+$/.test(id) ? `steam:${id}` : '';
  }
  if (source === 'epic' || /^epic:/.test(String(game.id || ''))) {
    const key = epicEntitlementKey(game);
    if (key) return key;
    const fromId = String(game.id || '').replace(/^epic:/, '');
    return fromId ? `epic:app:${fromId.toLowerCase()}` : '';
  }
  return game.id ? String(game.id) : '';
}
const ACCOUNT_ART_FIELDS = ['cover', 'header', 'hero', 'capsule', 'logo', 'icon',
  'coverCandidates', 'heroCandidates', 'headerCandidates', 'logoCandidates',
  'iconCandidates'];
// Completa `game` com o que `other` (mesmo jogo) já tinha: arte, nome
// real no lugar do provisório, horas/conquistas quando o novo não sabe.
function inheritAccountFields(game, other) {
  if (!other) return game;
  const out = { ...game };
  if (out.namePending && other.name && !other.namePending) {
    out.name = other.name; out.namePending = false;
  }
  if (!out.type && other.type) {
    out.type = other.type; out.isDlc = Boolean(other.isDlc);
    out.typePending = false;
    if (!out.parentAppid) out.parentAppid = other.parentAppid || '';
    if (!out.parentCatalogItemId) out.parentCatalogItemId = other.parentCatalogItemId || '';
  }
  for (const f of ACCOUNT_ART_FIELDS) {
    if ((!out[f] || (Array.isArray(out[f]) && !out[f].length)) && other[f]) out[f] = other[f];
  }
  if (out.accountPlaytimeMinutes == null && other.accountPlaytimeMinutes != null) {
    out.accountPlaytimeMinutes = other.accountPlaytimeMinutes;
  }
  if (!out.lastPlayedUnix && other.lastPlayedUnix) out.lastPlayedUnix = other.lastPlayedUnix;
  if (out.achievementsUnlocked == null && other.achievementsUnlocked != null) {
    out.achievementsUnlocked = other.achievementsUnlocked;
    out.achievementsTotal = other.achievementsTotal ?? out.achievementsTotal;
  }
  return out;
}
// Dedupe de uma lista de conta pela chave estável (+ id/appName como
// chave secundária, p/ o mesmo jogo vindo com id provisório e depois
// com appName não virar dois). Primeira ocorrência vence, completada
// pelas seguintes. Ordem de entrada preservada.
function dedupeAccountGames(games) {
  const byKey = new Map(), alias = new Map(), out = [];
  for (const g of games || []) {
    if (!g || !g.name) continue;
    const key = accountGameKey(g);
    if (!key) continue;
    const aliases = [key, String(g.id || '').toLowerCase(),
      g.source === 'epic' && g.appid ? `epic:app:${String(g.appid).toLowerCase()}` : '',
      g.catalogItemId ? `epic:catalog:${g.catalogItemId}` : ''].filter(Boolean);
    const existingKey = aliases.map(a => alias.get(a)).find(Boolean);
    if (existingKey) {
      const idx = out.findIndex(x => accountGameKey(x) === existingKey);
      if (idx >= 0) out[idx] = inheritAccountFields(out[idx], g);
      continue;
    }
    const entry = { ...g, accountKey: g.accountKey || key };
    byKey.set(key, entry);
    aliases.forEach(a => alias.set(a, key));
    out.push(entry);
  }
  return out;
}
// Substitui o conjunto salvo da conta pelo do sync novo: jogo que
// sumiu da conta some, repetido não duplica, e repetir o MESMO sync
// produz exatamente o mesmo conjunto (idempotente — provado em teste).
// Devolve também o diff p/ o main logar/mostrar progresso.
// previous/next: arrays de jogos (steamAccountGames/epicAccountGames
// ou o que estava salvo). opts: { inherit = true }
function replaceAccountGames(previous, next, opts = {}) {
  const prev = dedupeAccountGames(previous);
  // Alias do salvo: id antigo (epic:appName) casa com a chave nova.
  const prevAlias = new Map();
  for (const g of prev) {
    prevAlias.set(accountGameKey(g), g);
    if (g.id) prevAlias.set(String(g.id).toLowerCase(), g);
    if (g.source === 'epic' && g.appid) {
      prevAlias.set(`epic:app:${String(g.appid).toLowerCase()}`, g);
    }
    if (g.catalogItemId) prevAlias.set(`epic:catalog:${g.catalogItemId}`, g);
  }
  const fresh = dedupeAccountGames(next);
  const games = fresh.map(g => {
    if (opts.inherit === false) return g;
    const old = prevAlias.get(accountGameKey(g))
      || prevAlias.get(String(g.id || '').toLowerCase())
      || (g.catalogItemId ? prevAlias.get(`epic:catalog:${g.catalogItemId}`) : null);
    return inheritAccountFields(g, old);
  });
  const matchPrev = g => prevAlias.get(accountGameKey(g))
    || prevAlias.get(String(g.id || '').toLowerCase())
    || (g.catalogItemId ? prevAlias.get(`epic:catalog:${g.catalogItemId}`) : null)
    || (g.source === 'epic' && g.appid
      ? prevAlias.get(`epic:app:${String(g.appid).toLowerCase()}`) : null);
  const added = games.filter(g => !matchPrev(g)).map(accountGameKey);
  const keptGames = games.filter(g => matchPrev(g));
  const kept = keptGames.map(accountGameKey);
  const matchedPrev = new Set(keptGames.map(g => matchPrev(g)));
  const removed = prev.filter(g => !matchedPrev.has(g)).map(accountGameKey);
  const changed = games.filter(g => {
    const old = matchPrev(g);
    return old && (old.name !== g.name || Boolean(old.isDlc) !== Boolean(g.isDlc)
      || String(old.type || '') !== String(g.type || ''));
  }).map(accountGameKey);
  return { games, added, removed, kept, changed,
    total: games.length, previousTotal: prev.length };
}
function diffAccountGames(previous, next) {
  const { added, removed, kept, changed, total, previousTotal } =
    replaceAccountGames(previous, next, { inherit: false });
  return { added, removed, kept, changed, total, previousTotal };
}
module.exports = {
  parseLoginUsers, steamOpenIdUrl, STEAM_RETURN, steamIdFromClaimedId, parseOpenIdReturn,
  parseOwnedGames, parsePlayerSummary, steamProvisionalName,
  parseDynamicStoreUserdata, parseSteamGamesPage, steamAccountGames,
  planSteamMetadata, steamMetaFromAppDetails, classifySteamError,
  parseSteamAchievementsPage, parseSteamAchievementsSummary,
  parseSteamAchievementsResult, steamAchievementsUrls,
  steamCommunityLoginUrl, achievementsCacheState, parseSteamProfileXml,
  EPIC_CLIENT_ID, EPIC_CLIENT_SECRET, EPIC_UA, EPIC_TOKEN_URL, epicLoginUrl,
  extractEpicCode, parseEpicToken, epicTokenState, mergeEpicToken,
  epicEntitlementKey, parseEpicEntitlements, parseEpicEntitlementsPage,
  epicEntitlementsUrl, createEpicEntitlementsPager,
  parseEpicCatalog, planEpicCatalog, epicCatalogBulkUrl, epicAccountGames,
  classifyEpicError,
  accountGameKey, dedupeAccountGames, replaceAccountGames, diffAccountGames,
};
