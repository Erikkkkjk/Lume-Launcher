// Contas Steam/Epic: parsers puros (sem rede/Electron) p/ testar com fixtures.
const { steamCoverUrls, isSteamTool, isUselessSteamName, prettifyAppName,
  parseSteamAppDetails } = require('./games');
const { decodeHtmlEntities, stripHtmlTags, str, lower, strTrim, lowerTrim, asArray, nowMs, chunk, extractBalancedJson, numericAppid, KEPT_LIBRARY, enc, jsonParse, max, min, floor, fillEmptyFields, ART_FIELDS, bool, unique, values, entries, STEAM_COMMUNITY, num, txt, isArr, isNan, fromEntries, isObj, isStr, compactList, pick, byName, byStr, HOUR, embeddedJson, achieveRows, grabText, GRAY_ICON } = require('./text');

// ---------- Steam ----------
// Login é só pela página oficial numa partição persistente (main.js);
// STEAM_RETURN só serve p/ o main reconhecer e barrar esse retorno.
const STEAM_RETURN = 'http://localhost/lume-steam-auth';
// Provisório honesto: nunca número/appid na tela (era "Jogo Steam
// 1145360" para sempre, porque o provisório salvo era reaproveitado
// como nome real e o appdetails nunca mais era buscado).
function steamProvisionalName() {
  return 'Buscando nome…';
}

// ---------- Steam sem chave: sessão logada (dynamicstore / comunidade) ----------
// store.steampowered.com/dynamicstore/userdata (logado) devolve JSON com
// rgOwnedApps: [appid, ...]. Aceita objeto ou texto; NÃO filtra ferramentas
// aqui — quem monta a biblioteca (steamAccountGames) decide.
function parseDynamicStoreUserdata(input) {
  let data = input;
  if (isStr(input)) {
    try { data = jsonParse(input); } catch {
      // Texto não-JSON (ex.: HTML de login) ou JSON truncado: tenta resgatar
      // só o array rgOwnedApps, que é uma lista simples de números.
      const m = input.match(/"rgOwnedApps"\s*:\s*\[([0-9,\s]*)\]/);
      if (!m) return [];
      data = { rgOwnedApps: compactList(m[1].split(',').map(s => s.trim())) };
    }
  }
  return uniqueAppids(asArray(data && data.rgOwnedApps));
}
const numOrNull = v => (v == null || v === '' || isNan(num(v)) ? null : num(v));
// Appids numéricos únicos, na ordem (rgOwnedApps e afins).
function uniqueAppids(list) {
  return unique((list || []).map(v => txt(v ?? '').trim())
    .filter(id => /^\d+$/.test(id)));
}
// Horas da conta em campos claros e iguais nas duas lojas:
// accountPlaytimeMinutes/playtimeMinutes (minutos ou null = a loja não
// informou; 0 = informou zero), storeHours (h, 1 casa, ou null) e
// storePlaytimeSource ('steam'|'epic'|null). Nunca inventa número.
function storePlaytimeFields(minutes, source) {
  const m = numOrNull(minutes);
  const known = m != null && m >= 0;
  return { accountPlaytimeMinutes: known ? m : null,
    playtimeMinutes: known ? m : null,
    storeHours: known ? Math.round(m / 6) / 10 : null,
    storePlaytimeSource: known ? source : null };
}
const metaGetter = metaByAppid => id =>
  (metaByAppid instanceof Map ? metaByAppid.get(id) : metaByAppid[id]) || {};
// steamcommunity.com/my/games?tab=all (logado) embute `var rgGames = [...]`.
function parseSteamGamesPage(html) {
  const list = embeddedJson(html, /rgGames\s*=\s*\[/);
  if (!isArr(list)) return [];
  const byId = new Map();
  for (const g of list) {
    if (!isObj(g)) continue;
    const appid = txt(g.appid ?? g.appId ?? g.id ?? '').trim();
    if (!/^\d+$/.test(appid)) continue;
    const ach = (isObj(g.achievements)) ? g.achievements : {};
    const entry = {
      appid,
      name: str(g.name),
      // Sem campo de horas = null (desconhecido), nunca 0 inventado.
      playtimeMinutes: numOrNull(g.playtime_forever ?? g.playtimeForever
        ?? g.playtime_minutes ?? g.playtimeMinutes ?? g.playtime),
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
    if (!prev || (entry.playtimeMinutes ?? -1) > (prev.playtimeMinutes ?? -1)) byId.set(appid, entry);
  }
  return [...byId.values()];
}
// Monta jogos da conta Steam a partir de appids (dynamicstore) + metadados
// conhecidos (página de jogos / appdetails / cache). Mesmo formato de
// + achievementsUnlocked/Total (null se desconhecido) e
// accountPlaytimeMinutes null quando o tempo é desconhecido (≠ 0 jogado).
//
// v0.4.8 (feedback: "cada sync adiciona mais jogos"): appid sem nome NÃO
// some mais — entra já no primeiro sync com nome provisório honesto
// ('Buscando nome…', namePending=true) e o nome real só troca o
// rótulo do MESMO id quando o appdetails chega. Antes, o teto de 80
// appdetails/sync + omissão dos sem-nome fazia a biblioteca crescer a
// cada sync manual, com cara de duplicação. Para omitir os provisórios
// (comportamento antigo), passe { includeUnnamed: false } ou
// meta.includeUnnamed === false por jogo. Saída ordenada de forma
// determinística (DLC por último, nome, appid): o mesmo sync repetido
// produz exatamente o mesmo conjunto, na mesma ordem.
function steamAccountGames(appids, metaByAppid = {}, opts = {}) {
  const metaOf = metaGetter(metaByAppid);
  const includeUnnamed = opts.includeUnnamed !== undefined
    ? bool(opts.includeUnnamed)
    : !(metaByAppid instanceof Map) && metaByAppid.includeUnnamed !== false;
  const out = [];
  for (const appid of uniqueAppids(appids)) {
    const meta = metaOf(appid);
    const realName = strTrim(meta.name);
    const namePending = !realName || isUselessSteamName(realName, appid);
    if (namePending && (meta.includeUnnamed === false || !includeUnnamed)) continue;
    const name = namePending ? steamProvisionalName(appid) : realName;
    if (isSteamTool(appid, name)) continue;
    const type = lower(meta.type);
    out.push({
      id: `steam:${appid}`, accountKey: `steam:${appid}`,
      source: 'steam', appid, name, namePending, typePending: !type,
      // DLC da conta (rgOwnedApps inclui DLC): marcado aqui, agrupado
      // fora da grade por groupDlcs (library.js) no main.
      type, isDlc: meta.isDlc === true || type === 'dlc',
      parentAppid: str(meta.parentAppid || meta.fullgameAppid),
      ...pick(meta, 'parentName description', str),
      installed: false, installLocation: '', executable: '',
      launchUri: `steam://rungameid/${appid}`,
      ...storePlaytimeFields(meta.playtimeMinutes ?? meta.accountPlaytimeMinutes, 'steam'),
      lastPlayedUnix: numOrNull(meta.lastPlayedUnix ?? meta.rtime_last_played) || null,
      achievementsUnlocked: numOrNull(meta.achievementsUnlocked),
      achievementsTotal: numOrNull(meta.achievementsTotal),
      sizeBytes: null,
      ...steamCoverUrls(appid, { tinyImage: meta.tinyImage, headerImage: meta.headerImage || meta.header,
        capsuleImage: meta.capsuleImage, capsuleImageV5: meta.capsuleImageV5, iconUrl: meta.iconUrl }),
    });
  }
  return out.sort((a, b) => (num(a.isDlc) - num(b.isDlc))
    || byName(a, b) || (num(a.appid) - num(b.appid)));
}
// Planejador puro dos metadados que faltam (nome/tipo) p/ o main buscar
// appdetails em background ATÉ COMPLETAR, sem teto que exija vários
// syncs manuais. Devolve lotes na ordem de busca e a concorrência
// sugerida; quem falhou há pouco vai para `deferred` (com retryAt) e
// NÃO consome vaga de lote — era isso que travava o progresso: o main
// fatiava os 80 primeiros (incluindo os em failedAt) e os appids do
// fim da lista nunca eram alcançados.
// metaByAppid: { [appid]: { name, type, failedAt, notFound, playtimeMinutes } }
// opts: { now, batchSize=25, concurrency=6, failureTtlMs=6h,
//         notFoundRetryMs=7d, maxBatches=Infinity }
function planSteamMetadata(appids, metaByAppid = {}, opts = {}) {
  const now = num(opts.now ?? nowMs());
  const batchSize = max(1, num(opts.batchSize || 25));
  const concurrency = max(1, min(12, num(opts.concurrency || 6)));
  const failureTtlMs = num(opts.failureTtlMs ?? 6*HOUR);
  const notFoundRetryMs = num(opts.notFoundRetryMs ?? 168*HOUR);
  const metaOf = metaGetter(metaByAppid);
  const pending = [], deferred = [];
  let total = 0, complete = 0;
  for (const appid of uniqueAppids(appids)) {
    const meta = metaOf(appid);
    if (isSteamTool(appid, meta.name)) continue; // ferramenta não precisa de nome
    total += 1;
    const reasons = [];
    if (!strTrim(meta.name) || isUselessSteamName(meta.name, appid)) reasons.push('name');
    if (!strTrim(meta.type)) reasons.push('type');
    if (!reasons.length) { complete += 1; continue; }
    const failedAt = num(meta.failedAt || 0);
    const ttl = meta.notFound ? notFoundRetryMs : failureTtlMs;
    if (failedAt && now - failedAt < ttl) {
      deferred.push({ appid, reasons, retryAt: failedAt + ttl,
        notFound: bool(meta.notFound) });
      continue;
    }
    pending.push({ appid, reasons,
      playtimeMinutes: numOrNull(meta.playtimeMinutes ?? meta.accountPlaytimeMinutes) ?? 0 });
  }
  // Quem não tem nome primeiro (é o que o usuário vê faltando), depois
  // mais jogados, depois appid — ordem estável entre syncs.
  pending.sort((a, b) => (num(b.reasons.includes('name')) - num(a.reasons.includes('name')))
    || (b.playtimeMinutes - a.playtimeMinutes)
    || (num(a.appid) - num(b.appid)));
  deferred.sort((a, b) => a.retryAt - b.retryAt || num(a.appid) - num(b.appid));
  const maxBatches = opts.maxBatches === undefined ? Infinity : max(0, num(opts.maxBatches));
  const batches = chunk(pending, batchSize).slice(0, maxBatches)
    .map(b => b.map(p => p.appid));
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
function steamMetaFromAppDetails(appid, json, now = nowMs()) {
  const id = strTrim(appid);
  if (!/^\d+$/.test(id)) return null;
  const details = parseSteamAppDetails(json, id);
  if (details && details.name) {
    return { appid: id, name: details.name,
      isDlc: bool(details.isDlc), header: details.headerImage || '',
      ...pick(details, 'type parentAppid parentName headerImage capsuleImage capsuleImageV5 iconUrl description'),
      at: now, failedAt: 0, notFound: false };
  }
  const node = isObj(json) ? (json[id] || json[num(id)]) : null;
  if (node && node.success === false) {
    return { appid: id, name: '', type: '', failedAt: now, notFound: true };
  }
  return { appid: id, name: '', type: '', failedAt: now, notFound: false };
}
// Data de desbloqueio da página de conquistas: "Unlocked 12 Jan, 2024 @
// 3:45pm", "Unlocked Jan 12, 2024 @ 3:45pm" ou pt "Desbloqueado em 12 de
// jan. de 2024 às 15:45". Devolve segundos Unix ou null.
const PT_MONTHS = 'janfevmarabrmaijunjulagosetoutnovdez';
const EN_MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
function parseUnlockDate(text) {
  let s = stripHtmlTags(text)
    .replace(/^(unlocked|desbloquead[oa](\s+em)?)\s*:?\s*/i, '')
    .replace(/\s*@\s*/g, ' ').replace(/\s+às\s+/i, ' ')
    .replace(/(\d)(am|pm)\b/gi, '$1 $2');
  s = s.replace(/(\d{1,2})\s+de\s+([a-zç]{3,})\.?\s+de\s+(\d{4})/i,
    (_, d, mon, y) => {
      const i = PT_MONTHS.indexOf(mon.slice(0, 3).toLowerCase());
      return `${d} ${i >= 0 && i % 3 === 0 ? EN_MONTHS.slice(i, i + 3) : mon} ${y}`;
    });
  const t = Date.parse(s);
  return isNan(t) ? null : floor(t / 1000);
}
// Página de conquistas da comunidade: linhas .achieveRow com
// .achieveTxtHolder (h3 nome, h5 descrição), img de ícone e, quando
// desbloqueada, .achieveUnlockTime. Ícone travado vem na versão _gray;
// icon/iconGray são derivados um do outro por esse sufixo quando presente.
// Tolerante a aspas simples, ordem de atributos e JSON embutido
// (rgAchievements) de variantes da página.
function achievementFromParts({ name, description, src, achieved, unlockTime }) {
  const gray = GRAY_ICON.test(src || '');
  return {
    name, description: description || '', achieved: bool(achieved),
    unlockTime: achieved ? (unlockTime || null) : null,
    icon: src && !gray ? src : (gray ? src.replace(GRAY_ICON, '$1$2') : ''),
    iconGray: gray ? src : (src && !achieved ? src : ''),
  };
}
function parseSteamAchievementsPage(html) {
  const text = str(html);
  const out = [];
  for (const { tag, chunk } of achieveRows(text)) {
    const name = grabText(chunk, /<h3[^>]*>([\s\S]*?)<\/h3>/i)
      || grabText(chunk, /achieveTxt[^>]*>[\s\S]*?<[^>]+>([\s\S]*?)<\//i);
    if (!name) continue;
    const description = grabText(chunk, /<h5[^>]*>([\s\S]*?)<\/h5>/i);
    const img = chunk.match(/<img[^>]*\bsrc\s*=\s*["']([^"']+)["']/i);
    const src = img ? decodeHtmlEntities(img[1]) : '';
    const unlockText = (chunk.match(/achieveUnlockTime[^>]*>([\s\S]*?)<\/div>/i) || [])[1] || '';
    const unlockTime = unlockText ? parseUnlockDate(unlockText) : null;
    const achieved = bool(unlockText.trim())
      || /\b(unlocked|achieved)\b/i.test(tag)
      || /achieveUnlockTime/i.test(chunk);
    out.push(achievementFromParts({ name, description, src, achieved, unlockTime }));
  }
  if (out.length) return out;
  // Variante com JSON embutido: var rgAchievements = [...] / g_rgAchievements.
  const list = embeddedJson(text,
    /(?:rgAchievements|g_rgAchievements|achievementsData)\s*=\s*\[/);
  if (isArr(list)) {
      return list.filter(a => a && (a.name || a.displayName || a.title)).map(a =>
        achievementFromParts({
          name: txt(a.displayName || a.name || a.title),
          description: str(a.description || a.desc),
          src: str(a.icon || a.iconUrl || a.icongray),
          achieved: bool(a.achieved ?? a.unlocked ?? a.earned
            ?? (num(a.unlockTime || a.unlock_time) > 0)),
          unlockTime: numOrNull(a.unlockTime ?? a.unlock_time ?? a.earned_time),
        }));
  }
  return out;
}
// Resumo "X of Y achievements earned" / "X de Y conquistas" do topo da
// página (alimenta o card mesmo sem lista detalhada).
function parseSteamAchievementsSummary(html) {
  const text = stripHtmlTags(html);
  const m = text.match(/(\d+)\s+of\s+(\d+)\s+achievements?\s+earned/i)
    || text.match(/(\d+)\s+de\s+(\d+)\s+conquistas/i)
    || text.match(/(?:achievements?|conquistas)\s*(?:progress|progresso)?\s*[:\-]?\s*(\d+)\s*\/\s*(\d+)/i);
  if (!m) return null;
  const unlocked = num(m[1]), total = num(m[2]);
  return total > 0 && unlocked <= total ? { unlocked, total } : null;
}
const STEAM_ACH_ERRORS = fromEntries(
  ('login-required=Community pediu login.'
  + '|private-profile=Perfil Steam privado.'
  + '|no-achievements=Sem conquistas neste jogo.'
  + '|not-found=Steam não achou as conquistas.'
  + '|parse-failed=Página Steam ilegível.')
    .split('|').map(pair => pair.split('=')));
// Resultado completo p/ a UI: lista/resumo OU erro claro com código —
// nunca "—" mudo. Diagnóstico do bug v0.4.4: biblioteca vinha da loja
// (dynamicstore, logado) mas conquistas são da Community, cuja sessão
// pode não existir na mesma partição; a página então é login/privado.
function parseSteamAchievementsResult(html, opts = {}) {
  const text = str(html);
  const finalUrl = str(opts.finalUrl || opts.url);
  const status = num(opts.status || 0);
  const fail = code => ({ list: [], unlocked: null, total: null,
    summaryOnly: false, errorCode: code, error: STEAM_ACH_ERRORS[code] || code });
  if (status === 404) return fail('not-found');
  if (status === 401 || status === 403) return fail('login-required');
  const isLogin = /\/login(\/|$|\?)/.test(finalUrl)
    || (/id\s*=\s*["']loginForm["']|sign in to steam|entrar na steam/i.test(text)
      && !/achieveRow/.test(text));
  if (isLogin) return fail('login-required');
  if (/(this )?profile is private|(este )?perfil (é )?privado/i.test(text)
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
  const id = strTrim(appid);
  if (!/^\d+$/.test(id)) return [];
  const out = [];
  if (/^\d{17}$/.test(str(steamId))) {
    out.push({ kind: 'profile', url: `${STEAM_COMMUNITY}/profiles/${steamId}/stats/${id}/achievements/` });
    out.push({ kind: 'profile', url: `${STEAM_COMMUNITY}/profiles/${steamId}/stats/${id}/?tab=achievements` });
  }
  out.push({ kind: 'my', url: `${STEAM_COMMUNITY}/my/stats/${id}/achievements/` });
  out.push({ kind: 'my', url: `${STEAM_COMMUNITY}/my/stats/${id}/?tab=achievements` });
  out.push({ kind: 'defs', url: `${STEAM_COMMUNITY}/stats/${id}/achievements/` });
  return out;
}
// Login oficial da Community (mesma partição do login da loja) p/ quando
// o erro for login-required: abre a página oficial, senha nunca no app.
function steamCommunityLoginUrl() {
  return STEAM_COMMUNITY + '/login/home/?goto=';
}
// Validade do cache de conquistas: sucesso vale 6h; erro vale 15min
// (tenta de novo logo, sem martelar a Steam a cada clique).
function achievementsCacheState(entry, now = nowMs(), opts = {}) {
  if (!entry) return { fresh: false, stale: true, ageMs: null, reason: 'sem-cache' };
  const at = entry.at ? new Date(entry.at).getTime() : (entry.atMs || 0);
  if (!at || isNan(at)) return { fresh: false, stale: true, ageMs: null, reason: 'sem-data' };
  const ageMs = max(0, now - at);
  const ttl = entry.error ? (opts.errorTtlMs || 9e5) : (opts.ttlMs || 6*HOUR);
  return { fresh: ageMs < ttl, stale: ageMs >= ttl, ageMs,
    reason: ageMs < ttl ? 'cache-valido' : 'cache-vencido' };
}
// steamcommunity.com/profiles/<id>/?xml=1
function parseSteamProfileXml(xml) {
  const text = str(xml);
  const pick = tag => {
    const mm = text.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
    return mm ? stripHtmlTags(mm[1]) : '';
  };
  const steamId = pick('steamID64');
  if (!/^\d{17}$/.test(steamId)) return null;
  return { steamId, personaName: pick('steamID') };
}

// ---------- Epic (fluxo público do launcher, usado por Legendary/Heroic) ----------
const EPIC_CLIENT_ID = '34a02cf8f4414e29b15921876da36f9a';
const EPIC_CLIENT_SECRET = 'daafbccc737745039dffe53d94fc76cf'; // público, do próprio launcher Epic
const EPIC_UA = 'UELauncher/11.0.1-14907503+++Portal+Release-Live Windows/10.0.19041.1.256.64bit';
const EPIC_TOKEN_URL = 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
function epicLoginUrl() {
  const redirect = `https://www.epicgames.com/id/api/redirect?clientId=${EPIC_CLIENT_ID}&responseType=code`;
  return `https://www.epicgames.com/id/login?redirectUrl=${enc(redirect)}`;
}
// Código vem no JSON da página /id/api/redirect ou em ?code=/authorizationCode=.
function extractEpicCode(text) {
  const s = str(text);
  try { const j = jsonParse(s); if (j.authorizationCode) return txt(j.authorizationCode); } catch {}
  const m = s.match(/authorizationCode["'\s:=]+([A-Za-z0-9._-]+)/) || s.match(/[?&]code=([A-Za-z0-9._-]+)/);
  return m ? m[1] : '';
}
function parseEpicToken(json, now = nowMs()) {
  if (!json || !json.access_token || !json.account_id) return null;
  const expiresAt = json.expires_at ? Date.parse(json.expires_at) : NaN;
  const refreshExpiresAt = json.refresh_expires_at
    ? Date.parse(json.refresh_expires_at) : NaN;
  return {
    accessToken: txt(json.access_token),
    refreshToken: str(json.refresh_token),
    accountId: txt(json.account_id),
    displayName: str(json.displayName),
    expiresAt: isNan(expiresAt)
      ? now + (num(json.expires_in || 3600) * 1000) : expiresAt,
    refreshExpiresAt: isNan(refreshExpiresAt)
      ? (num(json.refresh_expires_in) > 0
        ? now + num(json.refresh_expires_in) * 1000 : null)
      : refreshExpiresAt,
  };
}
// Estado do token salvo, p/ o main decidir refresh sem adivinhar.
// expiresAt ausente/inválido = tratar como vencido (refresh), nunca
// como válido para sempre.
function epicTokenState(token, now = nowMs(), opts = {}) {
  const skewMs = num(opts.skewMs ?? 60000);
  if (!token || !token.accessToken) {
    return { valid: false, needsRefresh: false, hasRefreshToken: false,
      expiresInMs: null, reason: 'sem-token' };
  }
  const expiresAt = num(token.expiresAt || 0);
  const expiresInMs = expiresAt ? expiresAt - now : null;
  const hasRefreshToken = bool(token.refreshToken);
  const refreshExpired = bool(token.refreshExpiresAt)
    && num(token.refreshExpiresAt) <= now;
  const valid = bool(expiresAt) && expiresInMs > skewMs;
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
  if (previous.accountId && txt(previous.accountId) !== txt(fresh.accountId)) {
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
  const ns = strTrim((e && e.namespace));
  const cat = strTrim((e && e.catalogItemId));
  if (ns && cat) return `epic:${ns}:${cat}`;
  if (cat) return `epic:catalog:${cat}`;
  const app = lowerTrim((e && e.appName));
  return app ? `epic:app:${app}` : '';
}
const EPIC_OTHER_PLATFORM = /^(mac|linux|android|ios|playstation|xbox|nintendo)/i;
// Parse defensivo de uma página de entitlements. Aceita array cru ou
// envelope { entitlements: [...] } / { data: [...] }. Filtra: asset
// Unreal (namespace ue), consumível/moeda, inativo/revogado, outra
// plataforma explícita. DLC/addon entra marcado (groupDlcs agrupa).
// Sem catalogItemId mas com appName (ou vice-versa) entra incompleto
// em vez de sumir e reaparecer no sync seguinte. Dedupe pela chave
// estável dentro da página (repetição entre páginas é do paginador).
// Lista crua de entitlements (array ou envelope), ou null se ilegível.
function epicEntitlementList(json) {
  return isArr(json) ? json
    : (json && isArr(json.entitlements)) ? json.entitlements
    : (json && isArr(json.data)) ? json.data : null;
}
function parseEpicEntitlements(json) {
  const list = epicEntitlementList(json) || [];
  const byKey = new Map();
  for (const e of list) {
    if (!isObj(e)) continue;
    const namespace = strTrim(e.namespace);
    const catalogItemId = strTrim(e.catalogItemId);
    const appName = strTrim(e.appName);
    if (namespace === 'ue') continue; // asset do Unreal, não jogo
    if (!catalogItemId && !appName) continue; // sem identidade nenhuma
    const type = strTrim(e.entitlementType).toUpperCase();
    const isDlc = type === 'DLC' || type === 'ADDON';
    if (type && !isDlc && type !== 'EXECUTABLE') continue; // consumível etc.
    if (e.consumable === true && !isDlc) continue;
    if (e.active === false) continue;
    const status = strTrim(e.status).toUpperCase();
    if (status && status !== 'ACTIVE') continue;
    if (EPIC_OTHER_PLATFORM.test(str(e.platformType || e.platform))) continue;
    const entry = {
      namespace, catalogItemId, appName,
      entitlementName: str(e.entitlementName),
      entitlementType: type, isDlc,
      incomplete: !namespace || !catalogItemId,
    };
    entry.accountKey = epicEntitlementKey(entry);
    const prev = byKey.get(entry.accountKey);
    if (prev) {
      // Repetido: completa campos vazios; marca de DLC vence.
      fillEmptyFields(prev, entry,
        ['namespace', 'catalogItemId', 'appName', 'entitlementName']);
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
  const list = epicEntitlementList(json);
  if (!list) return { entitlements: [], rawCount: 0, total: null, malformed: true };
  const totalRaw = json && !isArr(json)
    ? (json.total ?? json.totalCount ?? json.count ?? json.totalEntitlements) : null;
  const total = totalRaw == null || isNan(num(totalRaw))
    ? null : num(totalRaw);
  return { entitlements: parseEpicEntitlements(list),
    rawCount: list.length, total, malformed: false };
}
function epicEntitlementsUrl(accountId, { start = 0, count = 1000 } = {}) {
  return 'https://entitlement-public-service-prod08.ol.epicgames.com'
    + `/entitlement/api/account/${enc(accountId)}`
    + `/entitlements?start=${max(0, num(start) || 0)}`
    + `&count=${max(1, num(count) || 1000)}`;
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
  const pageSize = max(1, num(opts.pageSize || opts.count || 1000));
  const maxPages = max(1, num(opts.maxPages || 200));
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
      const rawList = isArr(json) ? json
        : (json && (json.entitlements || json.data)) || [];
      const sigOf = e => (e && (e.catalogItemId || e.appName || e.entitlementName)) || '';
      const signature = page.rawCount
        ? `${page.rawCount}:${sigOf(rawList[0])}:${sigOf(rawList[rawList.length - 1])}`
        : '';
      const repeatedPage = bool(signature) && signature === lastSignature;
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
// Paginação parcial (servidor repetiu página, teto de páginas ou
// página ilegível) NUNCA substitui a biblioteca completa salva.
function epicPaginationIncomplete(stats) {
  return bool(stats && (stats.stalled || stats.truncated
    || stats.malformedPages > 0));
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
  for (const [id, item] of entries(json || {})) {
    if (!isObj(item)) continue;
    const cats = (item.categories || []).map(c => str(c.path));
    const isDlc = cats.some(c => /^(addons|dlc)/.test(c));
    const isGame = !isDlc && (!cats.length || cats.some(c => c.startsWith('games')));
    const releases = asArray(item.releaseInfo);
    const platformsOf = r => compactList(asArray(r.platform).length
      ? r.platform : [r.platform]).map(p => strTrim(p));
    const platforms = unique(releases.flatMap(r => compactList(platformsOf(r))));
    const windowsRelease = releases.find(r =>
      platformsOf(r).some(p => /^windows$/i.test(p)));
    const rel = windowsRelease || {};
    const mainGame = isObj(item.mainGameItem)
      ? item.mainGameItem : {};
    out[id] = {
      name: str(item.title), namespace: str(item.namespace),
      // appId só da release Windows: o de outra plataforma (Mac) virava
      // id diferente do manifesto instalado e duplicava o jogo.
      appName: str(rel.appId), isGame, isDlc,
      type: isDlc ? 'dlc' : '',
      platforms,
      windows: platforms.length ? bool(windowsRelease) : null,
      parentCatalogItemId: str(mainGame.id),
      parentNamespace: str(mainGame.namespace),
    };
    for (const [kind, types] of entries({
      icon: ['Thumbnail', 'DieselGameBoxTall', 'OfferImageTall'],
      cover: ['DieselGameBoxTall', 'OfferImageTall', 'Thumbnail'],
      header: ['DieselGameBox', 'OfferImageWide', 'Featured'],
      hero: ['DieselStoreFrontWide', 'OfferImageWide', 'DieselGameBox', 'Featured'],
      logo: ['DieselGameBoxLogo', 'ProductLogo'],
    })) out[id][kind] = pickImage(item.keyImages, types);
  }
  return out;
}
// Quais catalogItemIds faltam no cache e em que lotes buscar (bulk).
// Id que o catálogo não devolveu continua "faltando": o main pode
// guardar um marcador { missing: true, at } no cache p/ não buscar o
// mesmo id morto a cada sync — aqui ele conta como resolvido.
function planEpicCatalog(entitlements, catalogCache = {}, opts = {}) {
  const batchSize = max(1, num(opts.batchSize || 50));
  const cache = catalogCache || {};
  const ids = unique(compactList((entitlements || [])
    .map(e => strTrim((e && e.catalogItemId)))));
  const missingIds = ids.filter(id => !cache[id]);
  const batches = chunk(missingIds, batchSize);
  return { total: ids.length, cached: ids.length - missingIds.length,
    missingIds, batches, batchSize, done: missingIds.length === 0 };
}
function epicCatalogBulkUrl(ids, opts = {}) {
  const qs = (ids || []).map(id => `id=${enc(id)}`).join('&');
  const country = enc(opts.country || 'BR');
  const locale = enc(opts.locale || 'pt-BR');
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
    const isDlc = bool(e.isDlc || (meta && meta.isDlc));
    if (meta && meta.windows === false) continue; // só Mac/Linux/etc.
    if (meta && !meta.isGame && !isDlc) continue; // asset/aplicativo
    const appName = strTrim(e.appName || (meta && meta.appName));
    const accountKey = e.accountKey || epicEntitlementKey({ ...e, appName });
    if (!accountKey || byKey.has(accountKey)) continue;
    // Mesmo appName por dois entitlements (edições/namespaces): um só.
    const appKey = appName ? appName.toLowerCase() : '';
    if (appKey && seenApp.has(appKey) && !isDlc) continue;
    if (appKey && !isDlc) seenApp.add(appKey);
    const catalogName = strTrim((meta && meta.name));
    const fallbackName = prettifyAppName(e.entitlementName || appName);
    const namePending = !catalogName && !fallbackName;
    const name = catalogName || fallbackName || 'Buscando nome…';
    byKey.set(accountKey, {
      id: appName ? `epic:${appName}` : accountKey,
      accountKey, source: 'epic', appid: appName, name, namePending,
      installed: false,
      type: isDlc ? 'dlc' : '', isDlc,
      parentAppid: '', ...pick(meta, 'parentCatalogItemId parentNamespace'),
      namespace: e.namespace || (meta && meta.namespace) || '',
      catalogItemId: e.catalogItemId || '',
      installLocation: '', executable: '', launchUri: '',
      ...storePlaytimeFields(e.playtimeMinutes ?? e.accountPlaytimeMinutes, 'epic'),
      lastPlayedUnix: null, sizeBytes: null,
      capsule: (meta && meta.header) || '',
    });
    const game = byKey.get(accountKey);
    for (const kind of ['cover', 'header', 'hero', 'logo', 'icon']) {
      game[kind] = (meta && meta[kind]) || '';
      game[`${kind}Candidates`] = meta && meta[kind] ? [meta[kind]] : [];
    }
  }
  return [...byKey.values()].sort((a, b) => (num(a.isDlc) - num(b.isDlc))
    || byName(a, b) || byStr(a.accountKey, b.accountKey));
}
// Horas Epic: entitlement/catálogo NÃO trazem tempo jogado. A fonte é o
// library-service (mesmo Bearer do sync): GET .../playtime/account/<id>/all
// -> [{artifactId, totalTime}] com totalTime em SEGUNDOS (artifactId =
// appName do jogo). Falha/sem match = null honesto, nunca zero inventado.
function epicPlaytimeUrl(accountId) {
  return 'https://library-service.live.use1a.on.epicgames.com'
    + `/library/api/public/playtime/account/${enc(accountId)}/all`;
}
// -> {artifactIdMinusculo: minutos}. Aceita array cru ou {data:[...]};
// totalTimeMinutes (se vier) vence totalTime (segundos).
function parseEpicPlaytime(json) {
  const list = isArr(json) ? json
    : (json && isArr(json.data)) ? json.data : [];
  const out = {};
  for (const e of list) {
    const id = lowerTrim(e && (e.artifactId || e.appName || e.id));
    if (!id) continue;
    const minutes = e.totalTimeMinutes != null ? numOrNull(e.totalTimeMinutes)
      : numOrNull(e.totalTime) != null ? Math.round(num(e.totalTime) / 60)
      : null;
    if (minutes != null && minutes >= 0) out[id] = minutes;
  }
  return out;
}
// Aplica as horas Epic aos jogos da conta (casa por appid/appName).
function applyEpicPlaytime(games, json) {
  const byArtifact = parseEpicPlaytime(json);
  return (games || []).map(g => {
    const minutes = byArtifact[lowerTrim(g && (g.appid || g.appName))];
    return minutes == null ? g
      : { ...g, ...storePlaytimeFields(minutes, 'epic') };
  });
}

// Classificação de erro da Epic p/ o main mostrar o motivo exato em
// pt-BR (e só pedir reconexão quando a sessão morreu de verdade).
// Entrada: { status, json (corpo), error, phase: 'token'|'entitlements'|'catalog' }
function classifyEpicError(input = {}) {
  const status = num(input.status || (input.error && input.error.status) || 0);
  const body = isObj(input.json) ? input.json : {};
  const errorCode = str(body.errorCode || body.error);
  const base = { status: status || null, errorCode, phase: str(input.phase),
    retryable: false, needsReconnect: false };
  if (/invalid_grant|invalid_token|token.*(expired|invalid)|unauthorized/i.test(errorCode)
      || status === 401) {
    return { ...base, code: 'session-expired', needsReconnect: true,
      message: 'Sua sessão da Epic expirou. Conectar Epic.' + KEPT_LIBRARY };
  }
  if (status === 400 && base.phase === 'token') {
    return { ...base, code: 'session-expired', needsReconnect: true,
      message: 'Epic não renovou a sessão. Reconecte.' + KEPT_LIBRARY };
  }
  if (input.malformed || /malformed|parse|json/i.test(str(input.error && input.error.message))) {
    return { ...base, code: 'bad-response', retryable: true,
      message: 'Epic ilegível.' + KEPT_LIBRARY + ' Sincronize de novo.' };
  }
  return classifyStoreHttp('Epic', base, status, status === 408 || status === 403);
}
// Mesmo formato p/ a Steam (sessão da loja vs rede vs HTTP).
function classifySteamError(input = {}) {
  const status = num(input.status || (input.error && input.error.status) || 0);
  const base = { status: status || null, retryable: false, needsReconnect: false };
  if (input.loginRequired || status === 401 || status === 403) {
    return { ...base, code: 'session-expired', needsReconnect: true,
      message: 'Sessão da Steam expirou — reconecte a Steam.' + KEPT_LIBRARY };
  }
  return classifyStoreHttp('Steam', base, status, true);
}
// Ramos comuns (limite/servidor/HTTP/rede) das duas lojas.
function classifyStoreHttp(store, base, status, httpRetryable) {
  if (status === 429) {
    return { ...base, code: 'rate-limited', retryable: true,
      message: `${store} pediu p/ esperar.${KEPT_LIBRARY} Tente em minutos.` };
  }
  if (status >= 500) {
    return { ...base, code: 'server', retryable: true,
      message: `Servidor da ${store} falhou (HTTP ${status}).${KEPT_LIBRARY}` };
  }
  if (status > 0) {
    return { ...base, code: 'http', retryable: httpRetryable,
      message: `${store}: HTTP ${status}.${KEPT_LIBRARY}` };
  }
  return { ...base, code: 'network', retryable: true,
    message: `Sem conexão com a ${store}.${KEPT_LIBRARY}` };
}

// ---------- Sync idempotente (substituir o conjunto da conta) ----------
// Chave estável de um jogo de conta, venha ele do sync novo, do salvo
// em disco (versões antigas sem accountKey) ou do manifesto instalado.
function accountGameKey(game) {
  if (!game) return '';
  if (game.accountKey) return txt(game.accountKey);
  const source = str(game.source);
  const appid = strTrim(game.appid);
  if (source === 'steam' || /^steam:/.test(str(game.id))) {
    const id = /^\d+$/.test(appid) ? appid
      : str(game.id).replace(/^steam:/, '');
    return /^\d+$/.test(id) ? `steam:${id}` : '';
  }
  if (source === 'epic' || /^epic:/.test(str(game.id))) {
    const key = epicEntitlementKey(game);
    if (key) return key;
    const fromId = str(game.id).replace(/^epic:/, '');
    return fromId ? `epic:app:${fromId.toLowerCase()}` : '';
  }
  return game.id ? txt(game.id) : '';
}
const ACCOUNT_ART_FIELDS = ART_FIELDS;
// Completa `game` com o que `other` (mesmo jogo) já tinha: arte, nome
// real no lugar do provisório, horas/conquistas quando o novo não sabe.
function inheritAccountFields(game, other) {
  if (!other) return game;
  const out = { ...game };
  if (out.namePending && other.name && !other.namePending
      && !isUselessSteamName(other.name, out.appid)) {
    out.name = other.name; out.namePending = false;
  }
  if (!out.type && other.type) {
    out.type = other.type; out.isDlc = bool(other.isDlc);
    out.typePending = false;
    if (!out.parentAppid) out.parentAppid = other.parentAppid || '';
    if (!out.parentCatalogItemId) out.parentCatalogItemId = other.parentCatalogItemId || '';
  }
  fillEmptyFields(out, other, ACCOUNT_ART_FIELDS);
  if (out.accountPlaytimeMinutes == null && other.accountPlaytimeMinutes != null) {
    Object.assign(out, storePlaytimeFields(other.accountPlaytimeMinutes,
      other.storePlaytimeSource || out.source));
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
// Identidades do mesmo jogo de conta (chave estável, id, catálogo, app).
function accountAliases(g) {
  return compactList([accountGameKey(g), lower(g.id),
    g.catalogItemId ? `epic:catalog:${g.catalogItemId}` : '',
    g.source === 'epic' && g.appid ? `epic:app:${lower(g.appid)}` : '',
  ]);
}
function dedupeAccountGames(games) {
  const alias = new Map(), out = [];
  for (const g of games || []) {
    if (!g || !g.name) continue;
    const key = accountGameKey(g);
    if (!key) continue;
    const aliases = accountAliases(g);
    const existingKey = aliases.map(a => alias.get(a)).find(Boolean);
    if (existingKey) {
      const idx = out.findIndex(x => accountGameKey(x) === existingKey);
      if (idx >= 0) out[idx] = inheritAccountFields(out[idx], g);
      continue;
    }
    const entry = { ...g, accountKey: g.accountKey || key };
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
    for (const a of accountAliases(g)) prevAlias.set(a, g);
  }
  const matchPrev = g => accountAliases(g)
    .map(a => prevAlias.get(a)).find(Boolean) || null;
  const fresh = dedupeAccountGames(next);
  const pairs = fresh.map(g => [g, matchPrev(g)]);
  const games = pairs.map(([g, old]) => opts.inherit === false
    ? g : inheritAccountFields(g, old));
  const added = pairs.filter(([, old]) => !old).map(([g]) => accountGameKey(g));
  const keptPairs = pairs.filter(([, old]) => old);
  const kept = keptPairs.map(([g]) => accountGameKey(g));
  const matchedPrev = new Set(keptPairs.map(([, old]) => old));
  const removed = prev.filter(g => !matchedPrev.has(g)).map(accountGameKey);
  const changed = games.filter((g, i) => {
    const old = pairs[i][1];
    return old && (old.name !== g.name || bool(old.isDlc) !== bool(g.isDlc)
      || str(old.type) !== str(g.type));
  }).map(accountGameKey);
  return { games, added, removed, kept, changed,
    total: games.length, previousTotal: prev.length };
}
module.exports = {
  STEAM_RETURN, steamProvisionalName,
  parseDynamicStoreUserdata, parseSteamGamesPage, steamAccountGames,
  planSteamMetadata, steamMetaFromAppDetails, classifySteamError,
  parseSteamAchievementsPage, parseSteamAchievementsSummary,
  parseSteamAchievementsResult, steamAchievementsUrls,
  steamCommunityLoginUrl, achievementsCacheState, parseSteamProfileXml,
  EPIC_CLIENT_ID, EPIC_CLIENT_SECRET, EPIC_UA, EPIC_TOKEN_URL, epicLoginUrl,
  extractEpicCode, parseEpicToken, epicTokenState, mergeEpicToken,
  epicEntitlementKey, parseEpicEntitlements, parseEpicEntitlementsPage,
  epicEntitlementsUrl, createEpicEntitlementsPager, epicPaginationIncomplete,
  parseEpicCatalog, planEpicCatalog, epicCatalogBulkUrl, epicAccountGames,
  classifyEpicError, storePlaytimeFields, epicPlaytimeUrl,
  parseEpicPlaytime, applyEpicPlaytime,
  accountGameKey, dedupeAccountGames, replaceAccountGames,
};
