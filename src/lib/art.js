// Busca de arte multi-fonte pública sem chave (v0.4.6).
//
// Motivação (feedback do Erik): ZZZ e MoonSweepers ficavam sem capa/ícone
// (placeholder feio) quando a Steam não resolvia pelo nome. Ordem das
// fontes, sempre da mais confiável para a menos:
//   1. Steam oficial (appid conhecido ou storesearch pelo nome) — cadeias
//      separadas de capa 2:3 / ícone quadrado / banner largo em games.js.
//   2. Epic: GraphQL público da loja (searchStore, keyImages tipadas) e,
//      se ele falhar (ex.: challenge do Cloudflare), o CMS público
//      store-content por slug do nome.
//   3. GOG: catálogo público catalog.gog.com (coverVertical/logo/hero) e
//      o embed antigo como reserva.
//   4. Wikipedia/Wikimedia: API pública sem chave (generator=search +
//      pageimages); capa oficial costuma ser a imagem da página.
//   5. Imagens na web (último recurso): DuckDuckGo images (vqd + i.js) e
//      Bing images (HTML público), com validação dura de relevância —
//      "Moon Sweepers" NÃO pode virar foto da lua; sem candidato que
//      case nome+proporção+tamanho, fica o placeholder.
// Parsers puros (testáveis com fixtures); rede só via fetchJson injetado
// pelo main (mesma assinatura do fetchJson de lá: (url, opts, timeoutMs)
// -> {ok, status, json, text}). Capa manual (customCovers) sempre vence:
// applyArtToGame coloca a manual na frente e nunca a sobrescreve.
const G = require('./games');
const S = require('./scan');

const ART_KINDS = ['cover', 'icon', 'hero', 'logo', 'header'];
// Falha de busca expira curto (6h): jogo novo na loja aparece logo, sem
// martelar as fontes a cada atualização de biblioteca nem travar 7 dias.
const ART_MISS_TTL_MS = 6 * 3600 * 1000;
const ART_HIT_TTL_MS = G.ART_CACHE_TTL_MS; // 30 dias, igual ao cache Steam

// ---------- Nome limpo para busca ----------
// "MoonSweepers" -> "Moon Sweepers"; tira edição/ano/versão/tags de
// repack. Reusa a limpeza de pasta do scan e soma edição/ano no fim.
function cleanArtSearchName(name) {
  let s = S.cleanGameFolderName(String(name || ''));
  s = s.replace(/[™®©]/g, ' ')
    .replace(/\b(game of the year|goty|definitive|complete|ultimate|deluxe|gold|special|enhanced|remastered|anniversary|collector'?s|directors? cut|extended|premium|standard|base game)( edition)?\b/gi, ' ')
    .replace(/\bedition\b/gi, ' ')
    .replace(/\s*[-–—:]\s*(19|20)\d{2}\s*$/i, ' ')
    .replace(/\s+(19|20)\d{2}\s*$/i, ' ')
    .replace(/\s+v?\d+(\.\d+){1,3}\s*$/i, ' ')
    .replace(/\s+/g, ' ').replace(/[\s\-–—:]+$/, '').trim();
  return s || String(name || '').trim();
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
    const s = String(v || '').trim();
    if (s && !out.some(x => x.toLowerCase() === s.toLowerCase())) out.push(s);
  };
  const clean = cleanArtSearchName(name);
  add(clean);
  add(clean.split(/\s*[-–—:]\s*/)[0]);
  for (const v of S.searchNameVariants(name)) add(v);
  return out;
}
function slugifyName(name) {
  return cleanArtSearchName(name).toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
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
  return [...a].filter(w => b.has(w)).length / Math.max(a.size, b.size);
}
const NAME_MATCH_MIN = 0.85;

// ---------- Validação de candidata ----------
// Domínios lixo p/ arte de jogo: rede social, clipart, stock com marca
// d'água, wallpaper/fanart e thumb de vídeo. Melhor placeholder que
// capa errada/com marca.
const JUNK_HOST = /(^|\.)(pinterest\.[a-z.]+|pinimg\.com|etsy\.com|etsystatic\.com|alamy\.com|dreamstime\.com|shutterstock\.com|123rf\.com|clipart[a-z-]*\.[a-z]+|clipground\.com|wallpapers?\.[a-z]+|wallpaperaccess\.com|alphacoders\.com|deviantart\.com|wixmp\.com|ytimg\.com|fbcdn\.net|lookaside\.fbsbx\.com|tiktokcdn[a-z-]*\.com|redd\.it|redditmedia\.com)$/i;
const TRUSTED_HOST = /(steamstatic\.com|unrealengine\.com|epicgames\.com|gog-statics\.com|gog\.com|playstation\.com|sony\.com|xbox\.com|microsoft\.com|nintendo\.[a-z.]+|wikimedia\.org|wikipedia\.org|mobygames\.com|gamefaqs\.gamespot\.com|gamespot\.com|ign\.com|itch\.io|itch\.zone|hoYoverse\.com|hoyolab\.com)$/i;
const JUNK_PATH = /(sprite|favicon|avatar|placeholder|no[-_]?image|blank|1x1|pixel|tracking|watermark|sample|thumb(nail)?[-_]?(small|tiny|mini)|\/small\/|_small\.|_tiny\.|-150x150|-100x100|esrb|pegi|ratings?[-_]?footer)/i;

function normalizeArtUrl(url) {
  let u = String(url || '').trim();
  if (u.startsWith('//')) u = 'https:' + u;
  if (/^http:\/\//i.test(u)) u = 'https://' + u.slice(7); // cadeia cai p/ próxima se der 404
  return u;
}
// Dimensões embutidas na URL: 600x900, w_1024,h_683, ?w=650&h=366, _736x.
function extractUrlDims(url) {
  const u = String(url || '');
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
const KIND_RULES = {
  cover: { ratio: 2 / 3, minRatio: 0.48, maxRatio: 0.92, minW: 300, minH: 400 },
  icon: { ratio: 1, minRatio: 0.72, maxRatio: 1.4, minW: 128, minH: 128 },
  hero: { ratio: 16 / 9, minRatio: 1.35, maxRatio: 2.8, minW: 800, minH: 360 },
  header: { ratio: 1.75, minRatio: 1.25, maxRatio: 2.8, minW: 460, minH: 200 },
  logo: { ratio: 2.2, minRatio: 0.6, maxRatio: 6, minW: 200, minH: 60 },
};
// Host confiável (CDN de loja/Wikimedia) tem régua mais larga: arte
// oficial em proporção próxima vale mais que placeholder (capa da
// Wikipedia costuma ser ~300x450; thumb de loja nem sempre é 2:3 exato).
// Host qualquer mantém a régua dura acima; JUNK_* barra nos dois casos.
const TRUSTED_KIND_RULES = {
  cover: { minRatio: 0.45, maxRatio: 1.0, minW: 200, minH: 260 },
  icon: { minRatio: 0.6, maxRatio: 1.6, minW: 96, minH: 96 },
  hero: { minRatio: 1.2, maxRatio: 3.2, minW: 640, minH: 300 },
  header: { minRatio: 1.1, maxRatio: 3.2, minW: 400, minH: 160 },
  logo: { minRatio: 0.5, maxRatio: 8, minW: 160, minH: 48 },
};
function validateArtCandidate(cand, kind) {
  const url = normalizeArtUrl(cand && cand.url);
  const reasons = [];
  if (!/^https:\/\/[^\s]+$/i.test(url)) reasons.push('url-invalida');
  let host = '';
  try { host = new URL(url).hostname; } catch { reasons.push('url-invalida'); }
  if (host && JUNK_HOST.test(host)) reasons.push('dominio-lixo');
  const trusted = Boolean(host) && TRUSTED_HOST.test(host) && !JUNK_HOST.test(host);
  const rule = trusted
    ? { ...(KIND_RULES[kind] || KIND_RULES.cover),
      ...(TRUSTED_KIND_RULES[kind] || TRUSTED_KIND_RULES.cover) }
    : (KIND_RULES[kind] || KIND_RULES.cover);
  const pathOnly = url.split(/[?#]/)[0];
  // CDN de loja às vezes serve imagem sem extensão no caminho.
  if (!/\.(jpe?g|png|webp)$/i.test(pathOnly) && !trusted) {
    reasons.push('nao-e-imagem');
  }
  if (/\.(gif|svg|bmp|ico)$/i.test(pathOnly)) reasons.push('formato-ruim');
  if (JUNK_PATH.test(url)) reasons.push('sprite-ou-thumb');
  const fromUrl = extractUrlDims(url);
  const width = Number(cand && cand.width) || fromUrl.width;
  const height = Number(cand && cand.height) || fromUrl.height;
  if (width && width < rule.minW) reasons.push('largura-pequena');
  if (height && height < rule.minH) reasons.push('altura-pequena');
  let ratio = 0;
  if (width && height) {
    ratio = width / height;
    if (ratio < rule.minRatio || ratio > rule.maxRatio) reasons.push('proporcao-errada');
  }
  return { ok: reasons.length === 0, url, host, trusted, width, height, ratio, reasons };
}
// Pontuação p/ ordenar candidatas do mesmo tipo: proporção perto do
// ideal, tamanho generoso, domínio confiável, palavra-chave no nome do
// arquivo (cover/keyart/portrait p/ capa; icon/logo p/ ícone/logo).
function scoreArtCandidate(cand, kind, name) {
  const v = validateArtCandidate(cand, kind);
  if (!v.ok) return -Infinity;
  const rule = KIND_RULES[kind] || KIND_RULES.cover;
  let score = 0;
  if (v.ratio) score += 40 * (1 - Math.min(1, Math.abs(Math.log(v.ratio / rule.ratio))));
  else score += 8; // sem dimensão: pode ser, mas perde p/ quem prova
  if (v.width) score += Math.min(25, Math.log2(v.width / rule.minW + 1) * 10);
  if (TRUSTED_HOST.test(v.host)) score += 20;
  const u = v.url.toLowerCase();
  const kw = {
    cover: /(cover|key[-_]?art|portrait|box[-_]?art|library_600x900|gameboxtall|offerimagetall|coververtical)/,
    icon: /(icon|thumbnail|logo)/,
    hero: /(hero|key[-_]?art|banner|wide|background|primarypromo|storefrontwide)/,
    header: /(header|capsule|banner|wide|gamebox)/,
    logo: /(logo)/,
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
  return { cover: [], icon: [], hero: [], logo: [], header: [] };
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
    out[kind] = [...new Set([...b.slice(0, 3), ...e, ...b.slice(3)])].slice(0, 16);
  }
  return out;
}
function artCompleteness(art) {
  const has = k => Boolean(art && art[k] && art[k].length);
  return { cover: has('cover'), icon: has('icon'), hero: has('hero'),
    logo: has('logo'), header: has('header'),
    complete: has('cover') && has('icon') && has('hero'),
    any: ART_KINDS.some(has) };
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
  if (urls.some(u => /\/steam\/apps\/\d+\/[0-9a-f]{16,}\//i.test(String(u || '')))) {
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
const EPIC_SEARCH_QUERY = 'query searchStoreQuery($keywords:String!,$count:Int,$country:String,$locale:String){Catalog{searchStore(keywords:$keywords,count:$count,category:"games/edition/base|bundles/games",country:$country,locale:$locale,sortBy:"relevancy",sortDir:"DESC"){elements{title id namespace offerType keyImages{type url} categories{path} productSlug urlSlug}}}}';
function epicGraphqlSearchRequest(name, opts = {}) {
  return {
    url: EPIC_GRAPHQL_URL, method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: EPIC_SEARCH_QUERY, variables: {
      keywords: cleanArtSearchName(name), count: opts.count || 8,
      country: opts.country || 'BR', locale: opts.locale || 'pt-BR' } }),
  };
}
const EPIC_IMAGE_KINDS = {
  cover: ['DieselGameBoxTall', 'OfferImageTall', 'Thumbnail'],
  icon: ['Thumbnail', 'DieselGameBoxTall', 'OfferImageTall'],
  hero: ['DieselStoreFrontWide', 'OfferImageWide', 'Featured', 'DieselGameBox'],
  header: ['DieselGameBox', 'OfferImageWide', 'Featured'],
  logo: ['DieselGameBoxLogo', 'ProductLogo'],
};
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
  let best = null;
  for (const el of elements) {
    if (!el || !el.title) continue;
    const cats = (el.categories || []).map(c => String(c.path || ''));
    if (cats.some(c => /^(addons|dlc)/.test(c))
      || /^(ADD_ON|DLC)$/i.test(String(el.offerType || ''))) continue;
    const score = nameMatchScore(name, el.title);
    if (score < NAME_MATCH_MIN) continue;
    const art = epicKeyImagesToArt(el.keyImages, name);
    if (!artCompleteness(art).any) continue;
    if (!best || score > best.score) {
      best = { source: 'epic', score, name: el.title,
        namespace: String(el.namespace || ''), catalogItemId: String(el.id || ''),
        slug: String(el.productSlug || el.urlSlug || ''), art };
    }
  }
  return best;
}
// ---------- Epic: CMS público por slug (store-content) ----------
// Sem busca: o slug é derivado do nome ("hades", "zenless-zone-zero").
// As imagens vêm soltas nas páginas, com dimensão no nome do arquivo
// (…-1920x1080-….jpg); classifica por proporção + palavra-chave e só
// aceita se o productName casar com o jogo pedido.
function epicCmsUrls(name, opts = {}) {
  const locale = opts.locale || 'en-US';
  const slugs = [...new Set(artSearchVariants(name).map(slugifyName).filter(Boolean))];
  return slugs.slice(0, 3).map(slug =>
    `https://store-content-ipv4.ak.epicgames.com/api/${locale}/content/products/${slug}`);
}
function collectImageUrls(node, out = [], depth = 0) {
  if (!node || depth > 8 || out.length > 300) return out;
  if (typeof node === 'string') {
    for (const m of node.matchAll(/https:\/\/[^\s"'\\]+\.(?:jpe?g|png|webp)(?:\?[^\s"'\\]*)?/gi)) {
      out.push(m[0]);
    }
    return out;
  }
  if (Array.isArray(node)) { for (const v of node) collectImageUrls(v, out, depth + 1); return out; }
  if (typeof node === 'object') {
    for (const v of Object.values(node)) collectImageUrls(v, out, depth + 1);
  }
  return out;
}
function parseEpicCmsProduct(json, name) {
  if (!json || typeof json !== 'object') return null;
  const productName = String(json.productName || json._title || '');
  const score = nameMatchScore(name, productName);
  if (score < NAME_MATCH_MIN) return null;
  const urls = [...new Set(collectImageUrls(json.pages || json))];
  const cands = urls.map(url => ({ url }));
  const art = emptyArt();
  for (const kind of ART_KINDS) art[kind] = pickArtUrls(cands, kind, name);
  if (!artCompleteness(art).any) return null;
  return { source: 'epic-cms', score, name: productName,
    namespace: String(json.namespace || ''), slug: String(json._slug || ''), art };
}

// ---------- GOG: catálogo público ----------
// catalog.gog.com/v1/catalog?query=like:<nome> — relevância fraca (busca
// "hades" traz jogo com "chaos" na frente), por isso o match de nome é
// obrigatório. coverVertical = capa retrato, coverHorizontal = cápsula
// larga, galaxyBackgroundImage = banner, logo = logo.
function gogCatalogUrl(name, opts = {}) {
  const q = encodeURIComponent(`like:${cleanArtSearchName(name)}`);
  return `https://catalog.gog.com/v1/catalog?limit=${opts.limit || 10}`
    + `&order=desc%3Ascore&productType=in%3Agame&query=${q}`;
}
function gogEmbedUrl(name) {
  return 'https://embed.gog.com/games/ajax/filtered?mediaType=game&page=1'
    + `&search=${encodeURIComponent(cleanArtSearchName(name))}`;
}
function gogProductToArt(p, name) {
  const shot = (p.screenshots || [])
    .map(u => String(u || '').replace('_{formatter}', ''))
    .filter(Boolean).map(url => ({ url }));
  const art = emptyArt();
  art.cover = pickArtUrls([{ url: p.coverVertical }], 'cover', name);
  art.icon = pickArtUrls([{ url: p.logo }, { url: p.coverVertical }], 'icon', name);
  art.hero = pickArtUrls([{ url: p.galaxyBackgroundImage },
    { url: p.coverHorizontal }, ...shot], 'hero', name);
  art.header = pickArtUrls([{ url: p.coverHorizontal },
    { url: p.galaxyBackgroundImage }], 'header', name);
  art.logo = pickArtUrls([{ url: p.logo }], 'logo', name);
  return art;
}
function parseGogCatalog(json, name) {
  const products = json && (json.products || json._embedded && json._embedded.products);
  if (!Array.isArray(products)) return null;
  let best = null;
  for (const p of products) {
    if (!p || !p.title || (p.productType && p.productType !== 'game')) continue;
    const score = nameMatchScore(name, p.title);
    if (score < NAME_MATCH_MIN) continue;
    const art = gogProductToArt(p, name);
    if (!artCompleteness(art).any) continue;
    if (!best || score > best.score) {
      best = { source: 'gog', score, name: p.title,
        gogId: String(p.id || ''), slug: String(p.slug || ''), art };
    }
  }
  return best;
}
// Embed antigo (products[].image/logo2x/backgroundImage), reserva caso o
// catálogo novo mude. image costuma vir sem protocolo e com sufixo de
// tamanho (_product_card_v2_mobile_slider_639) — tira o sufixo pequeno.
function parseGogEmbed(json, name) {
  const products = json && json.products;
  if (!Array.isArray(products)) return null;
  let best = null;
  for (const p of products) {
    if (!p || !p.title) continue;
    const score = nameMatchScore(name, p.title);
    if (score < NAME_MATCH_MIN) continue;
    const big = u => normalizeArtUrl(String(u || '')
      .replace(/_(product_card|galaxy_collection)[^/.]*(\.(?:jpe?g|png|webp))$/i, '$2'));
    const art = gogProductToArt({
      coverVertical: big(p.image), coverHorizontal: big(p.backgroundImage || p.image),
      galaxyBackgroundImage: big(p.galaxyBackgroundImage || p.backgroundImage),
      logo: big(p.logo2x || p.logo), screenshots: [],
    }, name);
    if (!artCompleteness(art).any) continue;
    if (!best || score > best.score) {
      best = { source: 'gog', score, name: p.title,
        gogId: String(p.id || ''), slug: String(p.slug || ''), art };
    }
  }
  return best;
}

// ---------- Wikipedia/Wikimedia (pública, sem chave) ----------
// generator=search + pageimages: a imagem da página do jogo costuma ser
// a capa oficial (não-livre, às vezes só em tamanho pequeno — a régua
// relaxada de host confiável aceita ~300x450). Título tem que casar com
// o jogo (sufixo "(video game)" ignorado); sem match, null — página de
// personagem/trilha não vira capa.
function wikipediaSearchUrl(name) {
  const q = encodeURIComponent(`${cleanArtSearchName(name)} video game`);
  return 'https://en.wikipedia.org/w/api.php?action=query&generator=search'
    + `&gsrsearch=${q}&gsrnamespace=0&gsrlimit=5`
    + '&prop=pageimages|info&piprop=original|thumbnail&pithumbsize=800'
    + '&inprop=url&format=json';
}
function parseWikipediaSearch(json, name) {
  const pages = json && json.query && json.query.pages;
  if (!pages || typeof pages !== 'object') return null;
  const list = (Array.isArray(pages) ? pages : Object.values(pages))
    .filter(p => p && p.title)
    .sort((a, b) => (a.index || 99) - (b.index || 99));
  let best = null;
  for (const page of list) {
    const title = String(page.title)
      .replace(/\s*\((?:video game|computer game|game)\)\s*$/i, '').trim();
    const score = nameMatchScore(name, title);
    if (score < NAME_MATCH_MIN) continue;
    const cands = [page.original, page.thumbnail]
      .filter(img => img && img.source)
      .map(img => ({ url: img.source, width: Number(img.width) || 0,
        height: Number(img.height) || 0, title: page.title }));
    if (!cands.length) continue;
    const art = emptyArt();
    // Capa retrato também serve de ícone (régua confiável aceita);
    // imagem larga vira hero/header em vez de capa cortada.
    for (const kind of ['cover', 'icon', 'hero', 'header']) {
      art[kind] = pickArtUrls(cands, kind, name);
    }
    if (!artCompleteness(art).any) continue;
    if (!best || score > best.score) {
      best = { source: 'wikipedia', score, name: title, title: page.title,
        pageid: page.pageid || 0, pageUrl: page.fullurl || '', art };
    }
  }
  return best;
}

// ---------- Imagens na web (último recurso) ----------
function webArtQueries(name, kind = 'cover') {
  const clean = cleanArtSearchName(name);
  const byKind = {
    cover: [`${clean} game cover art`, `${clean} game key art`],
    icon: [`${clean} game icon logo png`],
    hero: [`${clean} game key art wallpaper`],
    logo: [`${clean} game logo png`],
    header: [`${clean} game banner key art`],
  };
  return byKind[kind] || byKind.cover;
}
// Relevância dura: todas as palavras significativas do nome têm que
// aparecer no título/URL/página de origem (ou o nome colado). Nome de
// uma palavra exige contexto de jogo/arte junto.
function webCandidateRelevant(cand, name) {
  const clean = cleanArtSearchName(name);
  const words = S.normalizeName(clean).split(' ')
    .filter(w => w.length > 2 || /^\d+$/.test(w));
  if (!words.length) return false;
  const hay = S.normalizeName([cand.title || '', cand.url || '',
    cand.pageUrl || ''].join(' '));
  const hayFlat = hay.replace(/ /g, '');
  if (hayFlat.includes(words.join(''))) return true;
  if (!words.every(w => hay.split(' ').includes(w) || hayFlat.includes(w))) return false;
  if (words.length === 1) {
    return /\b(game|cover|art|key|icon|logo|steam|epic|gog|poster|box)\b/.test(hay);
  }
  return true;
}
function webCandidatesToArt(candidates, name, kind) {
  const relevant = (candidates || []).filter(c => c && c.url
    && webCandidateRelevant(c, name));
  const art = emptyArt();
  art[kind] = pickArtUrls(relevant, kind, name);
  // A mesma busca pode render outro tipo se a proporção casar (ex.: key
  // art larga achada na busca de capa vira hero de reserva).
  for (const other of ART_KINDS) {
    if (other !== kind) art[other] = pickArtUrls(relevant, other, name, 3);
  }
  return art;
}
// DuckDuckGo: a página de imagens traz vqd="…"; i.js devolve JSON com
// results[].{image,thumbnail,width,height,title,url}.
function extractDdgVqd(html) {
  const m = String(html || '').match(/vqd=["']?([\d-]+)/);
  return m ? m[1] : '';
}
function ddgImagesPageUrl(query) {
  return `https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`;
}
function ddgImagesUrl(query, vqd) {
  return 'https://duckduckgo.com/i.js?l=us-en&o=json'
    + `&q=${encodeURIComponent(query)}&vqd=${encodeURIComponent(vqd)}&f=,,,&p=1`;
}
function parseDdgImages(json, name, kind = 'cover') {
  const results = json && json.results;
  if (!Array.isArray(results)) return null;
  const cands = results.map(r => r && {
    url: r.image, width: Number(r.width) || 0, height: Number(r.height) || 0,
    title: r.title || '', pageUrl: r.url || '',
  }).filter(Boolean);
  const art = webCandidatesToArt(cands, name, kind);
  return artCompleteness(art).any ? { source: 'web-ddg', art } : null;
}
// Bing: HTML com <a class="iusc" m="{&quot;murl&quot;:&quot;…&quot;,
// &quot;t&quot;:&quot;título&quot;,&quot;purl&quot;:&quot;…&quot;}">.
// Sem dimensão no m — extractUrlDims/score cuidam do resto.
function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function bingImagesUrl(query) {
  return `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2&first=1`;
}
function parseBingImages(html, name, kind = 'cover') {
  const cands = [];
  const re = /class="iusc"[^>]*\sm="([^"]+)"/g;
  let m;
  while ((m = re.exec(String(html || ''))) && cands.length < 60) {
    try {
      const d = JSON.parse(decodeHtmlEntities(m[1]));
      if (d && d.murl) {
        cands.push({ url: d.murl, title: d.t || '', pageUrl: d.purl || '',
          width: Number(d.mw) || 0, height: Number(d.mh) || 0 });
      }
    } catch { /* item quebrado: ignora */ }
  }
  if (!cands.length) return null;
  const art = webCandidatesToArt(cands, name, kind);
  return artCompleteness(art).any ? { source: 'web-bing', art } : null;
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
// fonte não-Steam); web entra p/ tipo que falta ou só tem chute Steam
// depois de Steam/Epic/GOG/Wikipedia.
async function findGameArt(name, opts = {}) {
  const fetchJson = opts.fetchJson;
  const sources = opts.sources || ['steam', 'epic', 'gog', 'wikipedia', 'web'];
  const cleanName = cleanArtSearchName(name);
  const result = { name: String(name || ''), cleanName, appid: '',
    sources: [], kindSources: { cover: [], icon: [], hero: [], logo: [], header: [] },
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
  // conta como "completo" p/ parar — Epic/GOG/Wikipedia/web ainda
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

  // 1) Steam: appid conhecido (cadeias de games.js) e/ou busca por nome.
  if (sources.includes('steam')) {
    let appid = /^\d+$/.test(String(opts.appid || '')) ? String(opts.appid) : '';
    let known = opts.knownArt || {};
    let hashed = G.hasHashedArtUrl({ ...known,
      tinyImage: known.tinyImage || known.tiny_image,
      headerImage: known.headerImage || known.header_image,
      capsuleImage: known.capsuleImage || known.capsule_image,
      iconUrl: known.iconUrl || known.icon });
    if (fetchJson && opts.steamSearch !== false && (!appid || !hashed)) {
      const match = await attempt('steam-storesearch', async () => {
        for (const term of artSearchVariants(name)) {
          const url = 'https://store.steampowered.com/api/storesearch/'
            + `?term=${encodeURIComponent(term)}&l=portuguese&cc=BR`;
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
        known = { ...known, tinyImage: known.tinyImage || match.tinyImage,
          headerImage: known.headerImage || match.headerImage,
          capsuleImage: known.capsuleImage || match.capsuleImage };
        hashed = G.hasHashedArtUrl(known);
        // appdetails: URLs exatas com hash (capa/ícone/header) do appid.
        const details = await attempt('steam-appdetails', async () => {
          const url = 'https://store.steampowered.com/api/appdetails'
            + `?appids=${match.appid}&filters=basic&cc=br&l=portuguese`;
          const { ok, json } = await callFetchJson(fetchJson, url);
          return ok ? G.parseSteamAppDetails(json, match.appid) : null;
        });
        if (details) {
          known = { ...known,
            headerImage: details.headerImage || known.headerImage,
            capsuleImage: details.capsuleImage || known.capsuleImage,
            capsuleImageV5: details.capsuleImageV5 || known.capsuleImageV5,
            iconUrl: details.iconUrl || known.iconUrl };
          result.steamDetails = details;
          hashed = G.hasHashedArtUrl(known);
        }
      }
    }
    if (appid) {
      if (!result.appid) result.appid = appid;
      const chains = G.steamArtCandidates(appid, known);
      absorb('steam', { cover: chains.cover, icon: chains.icon,
        hero: chains.hero, logo: chains.logo, header: chains.header });
      result.steamKnownArt = known;
      // Com URL com hash a arte Steam é comprovada: não gasta rede nas
      // outras fontes. Sem hash as URLs são chute da CDN — segue p/
      // Epic/GOG acrescentarem reserva real atrás da cadeia Steam.
      if (hashed) return finishArtResult(result);
    }
  }

  // 2) Epic: GraphQL da loja; se vier vazio/bloqueado, CMS por slug.
  if (sources.includes('epic') && fetchJson && !done()) {
    const gql = await attempt('epic-graphql', async () => {
      const req = epicGraphqlSearchRequest(name);
      const { ok, json } = await callFetchJson(fetchJson, req.url,
        { method: req.method, headers: req.headers, body: req.body });
      return ok ? parseEpicGraphqlSearch(json, name) : null;
    });
    if (gql) { absorb('epic', gql.art); result.epic = gql; }
    if (!result.sources.includes('epic')) {
      for (const url of epicCmsUrls(name)) {
        const cms = await attempt('epic-cms', async () => {
          const { ok, json } = await callFetchJson(fetchJson, url);
          return ok ? parseEpicCmsProduct(json, name) : null;
        });
        if (cms && absorb('epic-cms', cms.art)) { result.epic = result.epic || cms; break; }
      }
    }
  }

  // 3) GOG: catálogo público; embed antigo como reserva.
  if (sources.includes('gog') && fetchJson && !done()) {
    let gog = await attempt('gog-catalog', async () => {
      const { ok, json } = await callFetchJson(fetchJson, gogCatalogUrl(name));
      return ok ? parseGogCatalog(json, name) : null;
    });
    if (!gog) {
      gog = await attempt('gog-embed', async () => {
        const { ok, json } = await callFetchJson(fetchJson, gogEmbedUrl(name));
        return ok ? parseGogEmbed(json, name) : null;
      });
    }
    if (gog) { absorb('gog', gog.art); result.gog = gog; }
  }

  // 4) Wikipedia/Wikimedia: capa oficial da página do jogo, sem chave.
  if (sources.includes('wikipedia') && fetchJson && !done()) {
    const wiki = await attempt('wikipedia-search', async () => {
      const { ok, json } = await callFetchJson(fetchJson, wikipediaSearchUrl(name));
      return ok ? parseWikipediaSearch(json, name) : null;
    });
    if (wiki) { absorb('wikipedia', wiki.art); result.wikipedia = wiki; }
  }

  // 5) Web: só p/ tipo que falta OU só tem chute Steam (capa, ícone E
  // hero — placeholder retenta a cada atualização), DDG e depois Bing
  // por consulta, teto de consultas p/ não martelar.
  if (sources.includes('web') && fetchJson) {
    const missing = (opts.webKinds || ['cover', 'icon', 'hero'])
      .filter(k => !result.art[k] || !result.art[k].length
        || !hasProvenArt(result, k));
    const maxQueries = Math.max(3, missing.length + 1);
    let queries = 0;
    for (const kind of missing) {
      if (queries >= maxQueries) break;
      for (const query of webArtQueries(name, kind)) {
        if (queries >= maxQueries) break;
        queries += 1;
        const ddg = await attempt('web-ddg', async () => {
          const page = await callFetchJson(fetchJson, ddgImagesPageUrl(query));
          const vqd = extractDdgVqd(page.text);
          if (!vqd) return null;
          const { ok, json } = await callFetchJson(fetchJson,
            ddgImagesUrl(query, vqd), { headers: { Referer: 'https://duckduckgo.com/' } });
          return ok ? parseDdgImages(json, name, kind) : null;
        });
        if (ddg) absorb('web-ddg', ddg.art);
        if (hasProvenArt(result, kind)) break;
        const bing = await attempt('web-bing', async () => {
          const { ok, text } = await callFetchJson(fetchJson, bingImagesUrl(query));
          return ok ? parseBingImages(text, name, kind) : null;
        });
        if (bing) absorb('web-bing', bing.art);
        if (hasProvenArt(result, kind)) break;
      }
    }
  }
  return finishArtResult(result);
}
// Campos no formato que o jogo já usa (cover + coverCandidates etc.).
function artFields(art) {
  const a = art || emptyArt();
  const first = k => (a[k] && a[k][0]) || '';
  return {
    cover: first('cover'), coverCandidates: a.cover || [],
    icon: first('icon'), iconCandidates: a.icon || [],
    hero: first('hero'), heroCandidates: a.hero || [],
    logo: first('logo'), logoCandidates: a.logo || [],
    header: first('header'), headerCandidates: a.header || [],
    capsule: first('header'),
  };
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
// que funcionaram por tipo + fontes; entrada v2 (Steam) continua válida
// e artFromCacheEntry lê as duas. Falha: missAt + missExpiresAt curto.
function artCacheEntryV3(result, now = Date.now()) {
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
function artMissEntry(now = Date.now(), ttlMs = ART_MISS_TTL_MS) {
  return { v: 3, missAt: now, missExpiresAt: now + ttlMs };
}
// Entrada do cache (v2 ou v3) -> campos do jogo, ou null sem arte.
function artFromCacheEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.art && artCompleteness(entry.art).any) {
    return { appid: entry.appid || '', ...artFields(entry.art) };
  }
  const steam = G.steamArtFromCache(entry);
  return steam || null;
}
// Aplica arte achada/cacheada no jogo SEM sobrescrever capa manual:
// customCover (store.customCovers[id], caminho local ou file URL) fica
// como cover e na frente da cadeia; o resto da arte entra normal.
function applyArtToGame(game, fields, opts = {}) {
  if (!game || !fields) return game;
  const custom = opts.customCover || game.customCover || game.manualCover || '';
  const { appid, ...rest } = fields;
  Object.assign(game, rest);
  if (appid && !opts.artOnly) game.appid = appid;
  if (custom) {
    game.cover = custom;
    game.coverCandidates = [custom,
      ...(game.coverCandidates || []).filter(u => u !== custom)];
  }
  return game;
}

module.exports = {
  ART_KINDS, ART_MISS_TTL_MS, ART_HIT_TTL_MS, NAME_MATCH_MIN,
  cleanArtSearchName, artCacheKey, artSearchVariants, slugifyName, nameMatchScore,
  normalizeArtUrl, extractUrlDims, validateArtCandidate, scoreArtCandidate,
  pickArtUrls, emptyArt, mergeArtCandidates, artCompleteness, artFields,
  hasProvenArt, artResultComplete,
  epicGraphqlSearchRequest, parseEpicGraphqlSearch, epicKeyImagesToArt,
  epicCmsUrls, parseEpicCmsProduct,
  gogCatalogUrl, gogEmbedUrl, parseGogCatalog, parseGogEmbed,
  wikipediaSearchUrl, parseWikipediaSearch,
  webArtQueries, webCandidateRelevant, extractDdgVqd,
  ddgImagesPageUrl, ddgImagesUrl, parseDdgImages,
  bingImagesUrl, parseBingImages,
  findGameArt, artCacheEntryV3, artMissEntry, artFromCacheEntry, applyArtToGame,
};
