// Busca de arte multi-fonte pública sem chave (v0.4.6).
//
// Motivação (feedback do Erik): ZZZ e MoonSweepers ficavam sem capa/ícone
// (placeholder feio) quando a Steam não resolvia pelo nome. Ordem das
// fontes, sempre da mais confiável para a menos:
//   1. Steam oficial (appid conhecido ou storesearch pelo nome) — cadeias
//      separadas de capa 2:3 / ícone quadrado / banner largo em games.js.
//   2. Epic: GraphQL público da loja (searchStore, keyImages tipadas).
//   3. GOG: catálogo público catalog.gog.com (coverVertical/logo/hero).
//   4. Wikipedia/Wikimedia: API pública sem chave (generator=search +
//      pageimages); capa oficial costuma ser a imagem da página.
// (Busca de imagens na web DDG/Bing saiu na v0.5.2 p/ caber no payload:
// Steam/Epic/GOG/Wikipedia cobrem; sem candidato, fica o placeholder.)
// Parsers puros (testáveis com fixtures); rede só via fetchJson injetado
// pelo main (mesma assinatura do fetchJson de lá: (url, opts, timeoutMs)
// -> {ok, status, json, text}). Capa manual (customCovers) sempre vence:
// applyArtToGame coloca a manual na frente e nunca a sobrescreve.
const G = require('./games');
const S = require('./scan');
const { str, strTrim, nowMs, numericAppid, enc, max, min, bool, unique, values, assign, steamSearchUrl, steamAppDetailsUrl, fillEmptyFields } = require('./text');

const ART_KINDS = ['cover', 'icon', 'hero', 'logo', 'header'];
// Falha de busca expira curto (6h): jogo novo na loja aparece logo, sem
// martelar as fontes a cada atualização de biblioteca nem travar 7 dias.
const ART_MISS_TTL_MS = 6 * 3600 * 1000;
const ART_HIT_TTL_MS = G.ART_CACHE_TTL_MS; // 30 dias, igual ao cache Steam

// ---------- Nome limpo para busca ----------
// "MoonSweepers" -> "Moon Sweepers"; tira edição/ano/versão/tags de
// repack. Reusa a limpeza de pasta do scan e soma edição/ano no fim.
function cleanArtSearchName(name) {
  let s = S.cleanGameFolderName(str(name));
  s = s.replace(/[™®©]/g, ' ')
    .replace(/\b(game of the year|goty|definitive|complete|ultimate|deluxe|gold|enhanced|remastered|collector'?s|directors? cut|base game)( edition)?\b/gi, ' ')
    .replace(/\bedition\b/gi, ' ')
    .replace(/\s*[-–—:]\s*(19|20)\d{2}\s*$/i, ' ')
    .replace(/\s+(19|20)\d{2}\s*$/i, ' ')
    .replace(/\s+v?\d+(\.\d+){1,3}\s*$/i, ' ')
    .replace(/\s+/g, ' ').replace(/[\s\-–—:]+$/, '').trim();
  return s || strTrim(name);
}
// Chave única do artCache: nome grudado e nome limpo são o MESMO jogo
// ('MoonSweepers' e 'Moon Sweepers' -> 'moon sweepers'). O main deve
// usar esta chave p/ ler/gravar, senão o acerto de uma grafia não
// serve p/ outra e a busca (ou o placeholder) se repete à toa.
function artCacheKey(name) {
  return S.normalizeName(cleanArtSearchName(name));
}
// Variantes da mais limpa à crua (sem subtítulo ajuda em loja que lista
// só o título base; a crua ajuda quando o subtítulo é o diferencial).
function artSearchVariants(name) {
  const out = [];
  const add = v => {
    const s = strTrim(v);
    if (s && !out.some(x => x.toLowerCase() === s.toLowerCase())) out.push(s);
  };
  const clean = cleanArtSearchName(name);
  add(clean);
  add(clean.split(/\s*[-–—:]\s*/)[0]);
  for (const v of S.searchNameVariants(name)) add(v);
  return out;
}
// Confiança de que o item da loja é o mesmo jogo (0..1), mesma régua do
// pickSteamSearchMatch: exato/sem-espaços = 1, sigla (ZZZ) = 0.95,
// prefixo = 0.9, senão fração de palavras em comum.
function nameMatchScore(name, candidate) {
  const target = S.normalizeName(cleanArtSearchName(name));
  const cand = S.normalizeName(candidate);
  if (!target || !cand) return 0;
  const flat = s => s.replace(/ /g, '');
  if (cand === target || flat(cand) === flat(target)) return 1;
  const initials = s => s.split(' ').filter(Boolean)
    .map(w => (/^\d+$/.test(w) ? w : w[0])).join('');
  if (flat(target).length >= 3
    && (initials(cand) === flat(target) || initials(target) === flat(cand))) return 0.95;
  if (cand.startsWith(target) || target.startsWith(cand)
    || flat(cand).startsWith(flat(target)) || flat(target).startsWith(flat(cand))) return 0.9;
  const a = new Set(target.split(' ')), b = new Set(cand.split(' '));
  return [...a].filter(w => b.has(w)).length / max(a.size, b.size);
}
const NAME_MATCH_MIN = 0.85;

// ---------- Validação de candidata ----------
// Domínio lixo p/ arte (resíduo da busca web removida; candidatas hoje
// vêm só de Steam/Epic/GOG/Wikipedia).
const JUNK_HOST = /(^|\.)(pinterest\.[a-z.]+|pinimg\.com)$/i;
const TRUSTED_HOST = /((steamstatic|unrealengine|epicgames|gog-statics|gog)\.com|(wikimedia|wikipedia)\.org)$/i;
const JUNK_PATH = /(sprite|favicon|avatar|placeholder|no[-_]?image|blank|watermark|thumb(nail)?[-_]?(small|tiny|mini)|esrb|pegi)/i;

function normalizeArtUrl(url) {
  let u = strTrim(url);
  if (u.startsWith('//')) u = 'https:' + u;
  if (/^http:\/\//i.test(u)) u = 'https://' + u.slice(7); // cadeia cai p/ próxima se der 404
  return u;
}
// Dimensões embutidas na URL: 600x900, w_1024,h_683, ?w=650&h=366, _736x.
function extractUrlDims(url) {
  const u = str(url);
  let m = u.match(/(?:^|[^0-9])(\d{2,5})x(\d{2,5})(?:[^0-9]|$)/);
  if (m) return { width: Number(m[1]), height: Number(m[2]) };
  m = u.match(/w[_=](\d{2,5})[,&].*?h[_=](\d{2,5})/i)
    || u.match(/[?&](?:width|w)=(\d{2,5}).*?[?&](?:height|h)=(\d{2,5})/i);
  if (m) return { width: Number(m[1]), height: Number(m[2]) };
  m = u.match(/_(\d{3,5})x(?:[/?#.]|$)/);
  if (m) return { width: Number(m[1]), height: 0 };
  return { width: 0, height: 0 };
}
// Proporção/tamanho mínimos por tipo. Dimensão desconhecida não reprova
// (loja oficial nem sempre informa), só pontua menos; conhecida e fora
// da régua reprova (sprite/thumb minúsculo, capa deitada no tile 2:3…).
// [proporção ideal, proporção mín, proporção máx, largura mín, altura mín]
const KIND_RULES = {
  cover: [2 / 3, 0.48, 0.92, 300, 400], icon: [1, 0.72, 1.4, 128, 128],
  hero: [16 / 9, 1.35, 2.8, 800, 360], header: [1.75, 1.25, 2.8, 460, 200],
  logo: [2.2, 0.6, 6, 200, 60],
};
// Host confiável (CDN de loja/Wikimedia) tem régua mais larga: arte
// oficial em proporção próxima vale mais que placeholder (capa da
// Wikipedia costuma ser ~300x450; thumb de loja nem sempre é 2:3 exato).
// Host qualquer mantém a régua dura acima; JUNK_* barra nos dois casos.
// [proporção mín, proporção máx, largura mín, altura mín] (host confiável)
const TRUSTED_KIND_RULES = {
  cover: [0.45, 1.0, 200, 260], icon: [0.6, 1.6, 96, 96],
  hero: [1.2, 3.2, 640, 300], header: [1.1, 3.2, 400, 160],
  logo: [0.5, 8, 160, 48],
};
function validateArtCandidate(cand, kind) {
  const url = normalizeArtUrl(cand && cand.url);
  let host = '';
  try { host = new URL(url).hostname; } catch { /* url inválida */ }
  const trusted = bool(host) && TRUSTED_HOST.test(host) && !JUNK_HOST.test(host);
  const base = KIND_RULES[kind] || KIND_RULES.cover;
  const rule = trusted
    ? [base[0], ...(TRUSTED_KIND_RULES[kind] || TRUSTED_KIND_RULES.cover)]
    : base;
  const pathOnly = url.split(/[?#]/)[0];
  const fromUrl = extractUrlDims(url);
  const width = Number(cand && cand.width) || fromUrl.width;
  const height = Number(cand && cand.height) || fromUrl.height;
  const ratio = width && height ? width / height : 0;
  // CDN de loja às vezes serve imagem sem extensão no caminho.
  const ok = /^https:\/\/[^\s]+$/i.test(url) && bool(host)
    && !JUNK_HOST.test(host) && !JUNK_PATH.test(url)
    && !/\.(gif|svg|bmp|ico)$/i.test(pathOnly)
    && (trusted || /\.(jpe?g|png|webp)$/i.test(pathOnly))
    && !(width && width < rule[3]) && !(height && height < rule[4])
    && !(ratio && (ratio < rule[1] || ratio > rule[2]));
  return { ok, url, host, trusted, width, height, ratio };
}
// Pontuação p/ ordenar candidatas do mesmo tipo: proporção perto do
// ideal, tamanho generoso, domínio confiável, palavra-chave no nome do
// arquivo (cover/keyart/portrait p/ capa; icon/logo p/ ícone/logo).
function scoreArtCandidate(cand, kind, name) {
  const v = validateArtCandidate(cand, kind);
  if (!v.ok) return -Infinity;
  const rule = KIND_RULES[kind] || KIND_RULES.cover;
  let score = 0;
  if (v.ratio) score += 40 * (1 - min(1, Math.abs(Math.log(v.ratio / rule[0]))));
  else score += 8; // sem dimensão: pode ser, mas perde p/ quem prova
  if (v.width) score += min(25, Math.log2(v.width / rule[3] + 1) * 10);
  if (TRUSTED_HOST.test(v.host)) score += 20;
  const u = v.url.toLowerCase();
  const kw = {
    cover: /(cover(vertical)?|(key|box)[-_]?art|portrait|library_600x900|(gamebox|offerimage)tall)/,
    icon: /(icon|thumbnail|logo)/,
    hero: /(hero|key[-_]?art|banner|wide|background|primarypromo|storefrontwide)/,
    header: /(header|capsule|banner|wide|gamebox)/,
    logo: /logo/,
  }[kind];
  if (kw && kw.test(u)) score += 12;
  if (/\.png$/i.test(u.split(/[?#]/)[0]) && (kind === 'logo' || kind === 'icon')) score += 5;
  if (name && cand && cand.title) score += nameMatchScore(name, cand.title) * 15;
  return score;
}
// Lista ordenada de URLs válidas p/ um tipo (dedupe, melhor primeiro).
function pickArtUrls(candidates, kind, name, limit = 6) {
  const seen = new Set();
  return (candidates || [])
    .map(c => ({ url: normalizeArtUrl(typeof c === 'string' ? c : c && c.url),
      score: scoreArtCandidate(typeof c === 'string' ? { url: c } : c, kind, name) }))
    .filter(c => c.url && c.score > -Infinity && !seen.has(c.url) && seen.add(c.url))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(c => c.url);
}
function emptyArt() {
  return Object.fromEntries(ART_KINDS.map(k => [k, []]));
}
// Mescla artes de fontes em ordem de prioridade: URL da fonte anterior
// fica na frente; a seguinte só acrescenta reserva p/ o fallback.
function mergeArtCandidates(base, extra) {
  const out = emptyArt();
  for (const kind of ART_KINDS) {
    const b = base && base[kind] || [], e = extra && extra[kind] || [];
    // Cabeça da fonte prioritária primeiro, reserva da seguinte logo
    // atrás (a cadeia Steam tem 20+ chutes; sem isso a capa Epic real
    // ficaria no fim da fila e o renderer desistiria antes).
    out[kind] = unique([...b.slice(0, 3), ...e, ...b.slice(3)]).slice(0, 16);
  }
  return out;
}
function artCompleteness(art) {
  const has = k => bool(art && art[k] && art[k].length);
  return { ...Object.fromEntries(ART_KINDS.map(k => [k, has(k)])),
    complete: has('cover') && has('icon') && has('hero'),
    any: ART_KINDS.some(has) };
}
// Melhor item da lista cujo título casa com o nome (score mínimo);
// build(item, score) devolve o resultado ou null p/ pular o item.
function bestOf(list, name, titleOf, build) {
  let best = null;
  for (const item of list) {
    const title = titleOf(item);
    if (!title) continue;
    const score = nameMatchScore(name, title);
    if (score < NAME_MATCH_MIN) continue;
    const r = build(item, score, title);
    if (r && (!best || score > best.score)) best = r;
  }
  return best;
}
// Arte comprovada x chute Steam (v0.4.7): a cadeia Steam sem hash pode
// ser 404 inteira, então presença na lista NÃO é complete nem acerto
// de cache. Comprovada = URL Steam com hash OU arte daquele tipo vinda
// de fonte não-Steam (kindSources, registrado no absorb; resultado
// montado à mão sem kindSources cai p/ a lista geral de fontes).
function hasProvenArt(result, kind) {
  if (!result || typeof result !== 'object') return false;
  const art = result.art || {};
  const urls = (kind ? art[kind] : art.cover) || [];
  if (G.hasHashedArtUrl(result.steamKnownArt || {})) return true;
  if (urls.some(u => /\/steam\/apps\/\d+\/[0-9a-f]{16,}\//i.test(str(u)))) {
    return true;
  }
  const perKind = result.kindSources && kind ? result.kindSources[kind] : null;
  const sources = perKind && perKind.length ? perKind : (result.sources || []);
  return urls.length > 0 && sources.some(s => s !== 'steam');
}
function artResultComplete(result) {
  return artCompleteness(result && result.art).complete
    && hasProvenArt(result, 'cover') && hasProvenArt(result, 'icon')
    && hasProvenArt(result, 'hero');
}

// ---------- Epic: GraphQL público da loja ----------
// Mesmo searchStore que a loja web usa, sem chave/conta. keyImages vêm
// tipadas (DieselGameBoxTall = capa 2:3, Thumbnail = ícone quadrado,
// DieselStoreFrontWide = banner largo, DieselGameBoxLogo = logo).
const EPIC_GRAPHQL_URL = 'https://store.epicgames.com/graphql';
// País/idioma/contagem fixos na query (a query viaja no pacote).
const EPIC_SEARCH_QUERY = 'query q($k:String!){Catalog{searchStore(keywords:$k,count:8,category:"games/edition/base|bundles/games",country:"BR",locale:"pt-BR",sortBy:"relevancy"){elements{title id namespace offerType keyImages{type url} categories{path} productSlug urlSlug}}}}';
function epicGraphqlSearchRequest(name) {
  return {
    url: EPIC_GRAPHQL_URL, method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: EPIC_SEARCH_QUERY,
      variables: { k: cleanArtSearchName(name) } }),
  };
}
const EPIC_IMAGE_KINDS = Object.fromEntries(
  ('cover:DieselGameBoxTall OfferImageTall Thumbnail'
  + '|icon:Thumbnail DieselGameBoxTall OfferImageTall'
  + '|hero:DieselStoreFrontWide OfferImageWide Featured DieselGameBox'
  + '|header:DieselGameBox OfferImageWide Featured'
  + '|logo:DieselGameBoxLogo ProductLogo')
    .split('|').map(row => { const [kind, types] = row.split(':');
      return [kind, types.split(' ')]; }));
function epicKeyImagesToArt(keyImages, name) {
  const art = emptyArt();
  for (const kind of ART_KINDS) {
    const cands = [];
    for (const type of EPIC_IMAGE_KINDS[kind]) {
      for (const img of keyImages || []) {
        if (img && img.type === type && img.url) cands.push({ url: img.url });
      }
    }
    art[kind] = pickArtUrls(cands, kind, name);
  }
  return art;
}
function parseEpicGraphqlSearch(json, name) {
  const elements = json && json.data && json.data.Catalog
    && json.data.Catalog.searchStore && json.data.Catalog.searchStore.elements;
  if (!Array.isArray(elements)) return null;
  return bestOf(elements, name, el => {
    if (!el || !el.title) return '';
    const cats = (el.categories || []).map(c => str(c.path));
    return cats.some(c => /^(addons|dlc)/.test(c))
      || /^(ADD_ON|DLC)$/i.test(str(el.offerType)) ? '' : el.title;
  }, (el, score) => {
    const art = epicKeyImagesToArt(el.keyImages, name);
    return artCompleteness(art).any ? { source: 'epic', score, name: el.title,
      namespace: str(el.namespace), catalogItemId: str(el.id),
      slug: str(el.productSlug || el.urlSlug), art } : null;
  });
}
// ---------- GOG: catálogo público ----------
// catalog.gog.com/v1/catalog?query=like:<nome> — relevância fraca (busca
// "hades" traz jogo com "chaos" na frente), por isso o match de nome é
// obrigatório. coverVertical = capa retrato, coverHorizontal = cápsula
// larga, galaxyBackgroundImage = banner, logo = logo.
function gogCatalogUrl(name, opts = {}) {
  const q = enc(`like:${cleanArtSearchName(name)}`);
  return `https://catalog.gog.com/v1/catalog?limit=${opts.limit || 10}`
    + `&order=desc%3Ascore&productType=in%3Agame&query=${q}`;
}
function gogProductToArt(p, name) {
  const shot = (p.screenshots || [])
    .map(u => str(u).replace('_{formatter}', ''))
    .filter(Boolean).map(url => ({ url }));
  const byKind = {
    cover: [p.coverVertical], icon: [p.logo, p.coverVertical],
    hero: [p.galaxyBackgroundImage, p.coverHorizontal],
    header: [p.coverHorizontal, p.galaxyBackgroundImage], logo: [p.logo],
  };
  const art = emptyArt();
  for (const kind of ART_KINDS) {
    art[kind] = pickArtUrls([...byKind[kind].map(url => ({ url })),
      ...(kind === 'hero' ? shot : [])], kind, name);
  }
  return art;
}
function parseGogCatalog(json, name) {
  const products = json && (json.products || json._embedded && json._embedded.products);
  if (!Array.isArray(products)) return null;
  return bestOf(products, name,
    p => p && p.title && (!p.productType || p.productType === 'game') ? p.title : '',
    (p, score) => gogResult(p, gogProductToArt(p, name), score));
}
function gogResult(p, art, score) {
  return artCompleteness(art).any ? { source: 'gog', score, name: p.title,
    gogId: str(p.id), slug: str(p.slug), art } : null;
}
// ---------- Wikipedia/Wikimedia (pública, sem chave) ----------
// generator=search + pageimages: a imagem da página do jogo costuma ser
// a capa oficial (não-livre, às vezes só em tamanho pequeno — a régua
// relaxada de host confiável aceita ~300x450). Título tem que casar com
// o jogo (sufixo "(video game)" ignorado); sem match, null — página de
// personagem/trilha não vira capa.
function wikipediaSearchUrl(name) {
  const q = enc(`${cleanArtSearchName(name)} video game`);
  return 'https://en.wikipedia.org/w/api.php?action=query&generator=search'
    + `&gsrsearch=${q}&gsrnamespace=0&gsrlimit=5`
    + '&prop=pageimages|info&piprop=original|thumbnail&pithumbsize=800'
    + '&inprop=url&format=json';
}
function parseWikipediaSearch(json, name) {
  const pages = json && json.query && json.query.pages;
  if (!pages || typeof pages !== 'object') return null;
  const list = (Array.isArray(pages) ? pages : values(pages))
    .filter(p => p && p.title)
    .sort((a, b) => (a.index || 99) - (b.index || 99));
  return bestOf(list, name,
    page => String(page.title)
      .replace(/\s*\((?:video game|computer game|game)\)\s*$/i, '').trim(),
    (page, score, title) => {
      const cands = [page.original, page.thumbnail]
        .filter(img => img && img.source)
        .map(img => ({ url: img.source, width: Number(img.width) || 0,
          height: Number(img.height) || 0, title: page.title }));
      if (!cands.length) return null;
      // Capa retrato também serve de ícone (régua confiável aceita);
      // imagem larga vira hero/header em vez de capa cortada.
      const art = emptyArt();
      for (const kind of ['cover', 'icon', 'hero', 'header']) {
        art[kind] = pickArtUrls(cands, kind, name);
      }
      return artCompleteness(art).any ? { source: 'wikipedia', score,
        name: title, title: page.title, pageid: page.pageid || 0,
        pageUrl: page.fullurl || '', art } : null;
    });
}

// ---------- Orquestrador ----------
// fetchJson injetado (main): (url, opts, timeoutMs) -> {ok,json,text}.
// Aceita também retorno cru (json direto) p/ facilitar teste/uso futuro.
async function callFetchJson(fetchJson, url, opts, timeoutMs) {
  const res = await fetchJson(url, opts || {}, timeoutMs || 8000);
  if (res && typeof res === 'object' && ('ok' in res || 'json' in res || 'text' in res)) {
    return { ok: res.ok !== false, status: res.status || 0,
      json: res.json ?? null, text: res.text || '' };
  }
  return { ok: true, status: 200, json: res ?? null, text: '' };
}
// findGameArt(name, {fetchJson, appid, knownArt, sources, kinds,
//   steamSearch=true, webKinds}) -> {name, cleanName, appid, sources,
//   tried, errors, art:{cover:[],icon:[],hero:[],logo:[],header:[]},
//   complete, fields:{cover,coverCandidates,icon,iconCandidates,...}}
// Para assim que capa+ícone+hero estão comprovados (hash Steam ou
// fonte não-Steam) depois de Steam/Epic/GOG/Wikipedia.
async function findGameArt(name, opts = {}) {
  const fetchJson = opts.fetchJson;
  const sources = opts.sources || ['steam', 'epic', 'gog', 'wikipedia'];
  const cleanName = cleanArtSearchName(name);
  const result = { name: str(name), cleanName, appid: '',
    sources: [], kindSources: emptyArt(),
    tried: [], errors: [], art: emptyArt(), complete: false, proven: false };
  const absorb = (source, art) => {
    if (!art || !artCompleteness(art).any) return false;
    result.art = mergeArtCandidates(result.art, art);
    if (!result.sources.includes(source)) result.sources.push(source);
    for (const kind of ART_KINDS) {
      if (art[kind] && art[kind].length
        && !result.kindSources[kind].includes(source)) {
        result.kindSources[kind].push(source);
      }
    }
    return true;
  };
  // Cadeia Steam sem hash é chute de CDN (pode ser 404 em tudo): não
  // conta como "completo" p/ parar — Epic/GOG/Wikipedia ainda
  // acrescentam reserva real atrás dela, tipo a tipo. Com hash, o
  // retorno é imediato lá em cima.
  const done = () => artResultComplete(result);
  const attempt = async (label, fn) => {
    result.tried.push(label);
    try { return await fn(); } catch (e) {
      result.errors.push(`${label}: ${e && e.message || e}`);
      return null;
    }
  };
  // Fonte simples: busca JSON e parseia; erro/vazio vira null.
  const getParsed = (label, url, parse, opts) => attempt(label, async () => {
    const { ok, json } = await callFetchJson(fetchJson, url, opts);
    return ok ? parse(json) : null;
  });

  // 1) Steam: appid conhecido (cadeias de games.js) e/ou busca por nome.
  if (sources.includes('steam')) {
    let appid = numericAppid(opts.appid);
    let known = opts.knownArt || {};
    let hashed = G.hasHashedArtUrl({ ...known,
      tinyImage: known.tinyImage || known.tiny_image,
      headerImage: known.headerImage || known.header_image,
      capsuleImage: known.capsuleImage || known.capsule_image,
      iconUrl: known.iconUrl || known.icon });
    if (fetchJson && opts.steamSearch !== false && (!appid || !hashed)) {
      const match = await attempt('steam-storesearch', async () => {
        for (const term of artSearchVariants(name)) {
          const url = steamSearchUrl(term);
          const { ok, json } = await callFetchJson(fetchJson, url);
          const hit = ok && json ? S.pickSteamSearchMatch(name, json.items) : null;
          if (hit) return hit;
        }
        return null;
      });
      if (match) {
        // Busca por nome não troca o appid de jogo Steam já identificado
        // (artOnly do main); só preenche quando não havia appid.
        if (!appid) { appid = match.appid; result.appid = match.appid; }
        known = fillEmptyFields({ ...known }, match,
          ['tinyImage', 'headerImage', 'capsuleImage']);
        hashed = G.hasHashedArtUrl(known);
        // appdetails: URLs exatas com hash (capa/ícone/header) do appid.
        const details = await attempt('steam-appdetails', async () => {
          const url = steamAppDetailsUrl(match.appid, 'basic');
          const { ok, json } = await callFetchJson(fetchJson, url);
          return ok ? G.parseSteamAppDetails(json, match.appid) : null;
        });
        if (details) {
          known = fillEmptyFields({ ...known }, details,
            ['headerImage', 'capsuleImage', 'capsuleImageV5', 'iconUrl']);
          result.steamDetails = details;
          hashed = G.hasHashedArtUrl(known);
        }
      }
    }
    if (appid) {
      if (!result.appid) result.appid = appid;
      absorb('steam', G.steamArtCandidates(appid, known));
      result.steamKnownArt = known;
      // Com URL com hash a arte Steam é comprovada: não gasta rede nas
      // outras fontes. Sem hash as URLs são chute da CDN — segue p/
      // Epic/GOG acrescentarem reserva real atrás da cadeia Steam.
      if (hashed) return finishArtResult(result);
    }
  }

  const trySource = async (source, main) => {
    if (!sources.includes(source) || !fetchJson || done()) return;
    const found = await main();
    if (found) { absorb(source, found.art); result[source] = found; }
  };
  // 2) Epic: GraphQL da loja (CMS por slug saiu na v0.5.2, payload).
  await trySource('epic', async () => {
    const req = epicGraphqlSearchRequest(name);
    return getParsed('epic-graphql', req.url,
      json => parseEpicGraphqlSearch(json, name),
      { method: req.method, headers: req.headers, body: req.body });
  });

  // 3) GOG: catálogo público (embed antigo saiu na v0.5.2, payload).
  await trySource('gog',
    () => getParsed('gog-catalog', gogCatalogUrl(name),
      json => parseGogCatalog(json, name)));

  // 4) Wikipedia/Wikimedia: capa oficial da página do jogo, sem chave.
  await trySource('wikipedia',
    () => getParsed('wikipedia-search', wikipediaSearchUrl(name),
      json => parseWikipediaSearch(json, name)));

  return finishArtResult(result);
}
// Campos no formato que o jogo já usa (cover + coverCandidates etc.).
function artFields(art) {
  const a = art || emptyArt();
  const out = { capsule: (a.header && a.header[0]) || '' };
  for (const kind of ART_KINDS) {
    out[kind] = (a[kind] && a[kind][0]) || '';
    out[`${kind}Candidates`] = a[kind] || [];
  }
  return out;
}
function finishArtResult(result) {
  // complete só com capa+ícone+hero comprovados; só chute Steam fica
  // incompleto p/ o cache retentar na próxima atualização.
  result.complete = artResultComplete(result);
  result.proven = hasProvenArt(result);
  result.fields = artFields(result.art);
  return result;
}

// ---------- Cache v3 (compatível com store.artCache atual) ----------
// Mesma chave de sempre (normalizeName(nome) no main). v3 guarda as URLs
// que funcionaram por tipo + fontes. Falha: missAt + missExpiresAt curto.
function artCacheEntryV3(result, now = nowMs()) {
  if (!result || !artCompleteness(result.art).any) return null;
  const known = result.steamKnownArt || {};
  return {
    v: 3, appid: result.appid || '', name: result.cleanName || result.name || '',
    source: (result.sources || [])[0] || '', sources: result.sources || [],
    tinyImage: known.tinyImage || '', headerImage: known.headerImage || '',
    capsuleImage: known.capsuleImage || '',
    capsuleImageV5: known.capsuleImageV5 || '', iconUrl: known.iconUrl || '',
    // Recalcula: resultado só com chute Steam grava complete=false,
    // mesmo que quem chamou tenha marcado complete pela lista cheia.
    art: result.art, complete: artResultComplete(result), at: now,
  };
}
function artMissEntry(now = nowMs(), ttlMs = ART_MISS_TTL_MS) {
  return { v: 3, missAt: now, missExpiresAt: now + ttlMs };
}
// Entrada do cache v3 -> campos do jogo, ou null sem arte.
function artFromCacheEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return entry.art && artCompleteness(entry.art).any
    ? { appid: entry.appid || '', ...artFields(entry.art) } : null;
}
// Aplica arte achada/cacheada no jogo SEM sobrescrever capa manual:
// customCover (store.customCovers[id], caminho local ou file URL) fica
// como cover e na frente da cadeia; o resto da arte entra normal.
function applyArtToGame(game, fields, opts = {}) {
  if (!game || !fields) return game;
  const custom = opts.customCover || game.customCover || game.manualCover || '';
  const { appid, ...rest } = fields;
  assign(game, rest);
  if (appid && !opts.artOnly) game.appid = appid;
  if (custom) {
    game.cover = custom;
    game.coverCandidates = [custom,
      ...(game.coverCandidates || []).filter(u => u !== custom)];
  }
  return game;
}

module.exports = {
  ART_KINDS, ART_MISS_TTL_MS, NAME_MATCH_MIN,
  cleanArtSearchName, artCacheKey, artSearchVariants, nameMatchScore,
  normalizeArtUrl, extractUrlDims, validateArtCandidate, scoreArtCandidate,
  pickArtUrls, emptyArt, mergeArtCandidates, artCompleteness, artFields,
  hasProvenArt, artResultComplete,
  EPIC_SEARCH_QUERY, EPIC_GRAPHQL_URL, epicGraphqlSearchRequest, parseEpicGraphqlSearch, epicKeyImagesToArt,
  gogCatalogUrl, parseGogCatalog,
  wikipediaSearchUrl, parseWikipediaSearch,
  findGameArt, artCacheEntryV3, artMissEntry, artFromCacheEntry, applyArtToGame,
};
