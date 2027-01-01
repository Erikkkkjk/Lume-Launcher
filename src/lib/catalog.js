// Catálogo estilo GOG Galaxy (v0.5.2): busca pública sem chave nas
// três lojas (Steam storesearch + appdetails price_overview, Epic
// GraphQL searchStore com price, GOG catalog). Preço SÓ quando a fonte
// traz — sem preço na resposta, price=null, nunca número inventado.
// Parsers puros + orquestração com fetchJson injetado pelo main
// (fetchJson(url, opts, timeoutMs) -> {ok, status, json}).
const { steamCoverUrls } = require('./games');
const { epicKeyImagesToArt, gogCatalogUrl, cleanArtSearchName, EPIC_SEARCH_QUERY, EPIC_GRAPHQL_URL, epicSearchElements, isEpicDlcElement } = require('./art');
const { strTrim, str, errWith, enc, round, bool, entries, STEAM_STORE, steamSearchUrl, steamAppDetailsUrl, num, txt, isArr, isNan, jsonStr, isObj, isStr, compactList, pick, byName, squashTrim } = require('./text');

const LIMIT = 8; // por fonte; a UI mostra o conjunto
const STORE_LABELS = { steam: 'Steam', epic: 'Epic', gog: 'GOG' };
const STORE_ORDER = ['steam', 'epic', 'gog'];
// Chave do MESMO jogo entre lojas: sem acento/pontuação/marca e sem
// sufixo de edição (a mesma base muda de nome entre Steam/Epic/GOG).
// Número de sequência fica: "Hades" != "Hades II".
function normalizeGameName(name) {
  return squashTrim(str(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[™®©]/g, ' ').replace(/&/g, ' e ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+(game of the year|goty|definitive|complete|ultimate|deluxe|gold|enhanced|remastered|collectors|director s cut|base game)( edition)?\s*$/, ' ')
    .replace(/\s+edition\s*$/, ' '));
}
// Gêneros SÓ quando a fonte traz (appdetails/GOG/Epic tags); senão [].
const genreNames = list => [...new Set(compactList((isArr(list) ? list : [])
  .map(g => strTrim(g && (g.description ?? g.name ?? g)))))];
const money = (currency, final, initial, formatted) => {
  if (final == null || isNan(num(final))) return null;
  const f = num(final), i = initial == null ? f : num(initial);
  return { currency: currency || 'BRL', final: f, initial: i,
    discountPercent: i > 0 && f < i ? round((1 - f / i) * 100) : 0,
    formatted: formatted || (f === 0 ? 'Grátis'
      : (currency === 'BRL' ? `R$ ${f.toFixed(2).replace('.', ',')}` : '')) };
};
const result = (r) => ({ ...r, store: STORE_LABELS[r.source] || r.source,
  nameKey: normalizeGameName(r.name), genres: genreNames(r.genres),
  onSale: bool(r.price && r.price.discountPercent > 0) });

// ---------- Steam ----------
function parseSteamSearch(json) {
  const items = (json && isArr(json.items)) ? json.items : [];
  const out = [];
  for (const it of items) {
    const appid = strTrim((it && it.id));
    if (!/^\d+$/.test(appid) || !it.name) continue;
    if (it.type && it.type !== 'app') continue; // DLC fora do catálogo
    if (it.platforms && it.platforms.windows === false) continue;
    const art = steamCoverUrls(appid, { tinyImage: it.tiny_image });
    // storesearch com cc=BR às vezes já traz price (centavos).
    const p = isObj(it.price)
      ? money(it.price.currency, it.price.final / 100, it.price.initial / 100)
      : null;
    out.push(result({ id: `steam:${appid}`, source: 'steam', appid,
      name: txt(it.name), genres: it.genres,
      ...pick(art, 'cover hero header icon'), price: p,
      url: `${STEAM_STORE}/app/${appid}/` }));
    if (out.length >= LIMIT) break;
  }
  return out;
}
// appdetails?appids=a,b,c&filters=price_overview (único filtro que a
// Steam aceita p/ vários appids de uma vez) -> { appid: price }.
function parseSteamPrices(json) {
  const out = {};
  for (const [appid, node] of entries(json || {})) {
    const po = node && node.success && node.data && node.data.price_overview;
    if (!po) continue;
    const p = money(po.currency, po.final / 100, po.initial / 100,
      po.final_formatted || '');
    if (p) {
      if (num(po.discount_percent) > 0) p.discountPercent = num(po.discount_percent);
      out[appid] = p;
    }
  }
  return out;
}

// ---------- Epic ----------
// Mesma busca da arte (art.js) + preço: derivada p/ não duplicar a query.
const EPIC_CATALOG_QUERY = EPIC_SEARCH_QUERY.replace('urlSlug}}}}',
  'urlSlug price(country:"BR"){totalPrice{discountPrice originalPrice currencyCode} fmtPrice(locale:"pt-BR"){discountPrice originalPrice}}}}}}');
function epicCatalogSearchRequest(query) {
  return { url: EPIC_GRAPHQL_URL, method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: jsonStr({ query: EPIC_CATALOG_QUERY,
      variables: { k: cleanArtSearchName(query) } }) };
}
function parseEpicSearch(json) {
  const elements = epicSearchElements(json);
  if (!elements) return null; // formato inesperado
  const out = [];
  for (const el of elements) {
    if (!el || !el.title || !el.id || isEpicDlcElement(el)) continue;
    const cats = (el.categories || []).map(c => str(c.path));
    const art = epicKeyImagesToArt(el.keyImages, el.title);
    const tp = el.price && el.price.totalPrice;
    // discountPrice/originalPrice vêm em centavos; fmtPrice já formatado.
    const p = tp ? money(tp.currencyCode, tp.discountPrice / 100,
      tp.originalPrice / 100,
      (el.price.fmtPrice && el.price.fmtPrice.discountPrice) || '') : null;
    const slug = str(el.productSlug || el.urlSlug).replace(/\/home$/, '');
    const first = kind => (art[kind] || [])[0] || '';
    out.push(result({ id: `epic:${el.namespace || ''}:${el.id}`, source: 'epic',
      namespace: str(el.namespace), offerId: txt(el.id),
      name: txt(el.title), genres: el.tags || cats.filter(c=>c.startsWith('genre/')).map(c=>c.slice(6).replace(/-/g,' ')),
      cover: first('cover'), hero: first('hero'),
      header: first('header'), icon: first('icon'),
      price: p,
      url: 'https://store.epicgames.com/pt-BR/' + (slug ? `p/${slug}` : '') }));
    if (out.length >= LIMIT) break;
  }
  return out;
}

// ---------- GOG ----------
// O catalog.gog.com muda o formato de preço entre versões; aceita os
// formatos conhecidos e só emite preço se der p/ ler número de verdade.
function parseGogPrice(p) {
  const price = p && p.price;
  if (!isObj(price)) return null;
  const parseNum = v => {
    if (typeof v === 'number') return v;
    let s = str(v);
    // "R$ 1.299,99" (pt) x "19.99" (embed): vírgula decide o formato.
    s = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
    const m = s.match(/-?\d+(\.\d+)?/);
    return m ? num(m[0]) : null;
  };
  // embed: {amount, baseAmount, finalAmount, discountPercentage, symbol}
  if (price.finalAmount != null || price.amount != null) {
    const amount = parseNum(price.finalAmount ?? price.amount);
    const base = parseNum(price.baseAmount ?? price.finalAmount ?? price.amount);
    const r = money(price.currency || 'BRL', amount, base,
      isStr(price.final) ? price.final : '');
    if (r && num(price.discountPercentage) > 0) {
      r.discountPercent = num(price.discountPercentage);
    }
    return r;
  }
  // catalog v1: {final: "R$ 24,99", base: "R$ 49,99", discount: "-50%"}
  if (price.final != null) {
    const r = money(price.currency || 'BRL', parseNum(price.final),
      parseNum(price.base ?? price.final),
      isStr(price.final) && /[A-Za-z$€]/.test(price.final) ? price.final : '');
    const d = parseNum(price.discount);
    if (r && d) r.discountPercent = Math.abs(d);
    return r;
  }
  return null;
}
function parseGogSearch(json) {
  const products = json && (json.products
    || (json._embedded && json._embedded.products));
  if (!isArr(products)) return null;
  const out = [];
  for (const p of products) {
    if (!p || !p.title || (p.productType && p.productType !== 'game')) continue;
    out.push(result({ id: `gog:${p.id || p.slug}`, source: 'gog',
      gogId: str(p.id), slug: str(p.slug),
      name: txt(p.title), genres: p.genres,
      cover: p.coverVertical || '', hero: p.galaxyBackgroundImage || p.coverHorizontal || '',
      header: p.coverHorizontal || '', icon: p.logo || '',
      price: parseGogPrice(p),
      url: 'https://www.gog.com/pt' + (p.slug ? `/game/${p.slug}` : '') }));
    if (out.length >= LIMIT) break;
  }
  return out;
}

// ---------- busca nas três fontes ----------
// Devolve {results, errors:{steam?,epic?,gog?}} (mensagem pt-BR por
// fonte que falhou). Fonte que falha não derruba as outras.
async function searchCatalog(query, fetchJson) {
  const q = strTrim(query).slice(0, 80);
  if (q.length < 2) return { results: [], errors: {} };
  const { get, run, errors } = sourceRunner(fetchJson);
  const [steam, epic, gog] = await Promise.all([
    run('steam', 'Steam', async () => {
      const json = await get(steamSearchUrl(q));
      const list = parseSteamSearch(json);
      // Preço completo (com desconto) num pedido só p/ os appids achados.
      if (list.length) {
        try {
          const prices = parseSteamPrices(await get(
            steamAppDetailsUrl(list.map(g => g.appid).join(','), 'price_overview')));
          for (const g of list) {
            if (prices[g.appid]) { g.price = prices[g.appid]; g.onSale = g.price.discountPercent > 0; }
          }
        } catch { /* fica o preço do storesearch, se veio */ }
      }
      return list;
    }),
    epicRun(run, get, q),
    run('gog', 'GOG', async () => parseGogSearch(await get(
      `${gogCatalogUrl(q, { limit: LIMIT })}&locale=pt-BR&currencyCode=BRL&countryCode=BR`))),
  ]);
  // Promoções primeiro dentro de cada fonte já é ordem da loja; aqui só
  // junta mantendo a relevância de cada fonte (Steam, Epic, GOG).
  return { results: [...steam, ...epic, ...gog], errors };
}

const epicRun = (run, get, q) => run('epic', 'Epic', async () => {
  const req = epicCatalogSearchRequest(q);
  return parseEpicSearch(await get(req.url,
    { method: req.method, headers: req.headers, body: req.body }));
});
// Executor por fonte: quem falha vira errors[chave] pt-BR, outras seguem.
function sourceRunner(fetchJson) {
  const errors = {};
  const get = async (url, opts) => {
    const { ok, status, json } = await fetchJson(url, opts || {}, 12000);
    if (!ok) throw errWith('http', { status });
    return json;
  };
  const run = async (key, label, fn) => {
    try {
      const r = await fn();
      if (r == null) throw new Error('formato');
      return r;
    } catch (e) {
      errors[key] = e && e.status
        ? `${label}: HTTP ${e.status}.`
        : `Falha ao buscar na ${label}.`;
      return [];
    }
  };
  return { get, run, errors };
}

// ---------- promoções / preços lado a lado / recomendados (v0.5.3) ----------
// Entrada: lista plana, {results:[...]} ou {steam,epic,gog:[...]}.
// Preço nunca muda de loja: oferta carrega source/store + price EXATO
// da fonte (null = fonte sem preço ou sem o jogo).
function flattenResults(input) {
  const list = isArr(input) ? input
    : input && isArr(input.results) ? input.results
    : STORE_ORDER.flatMap(k => (input && isArr(input[k])) ? input[k] : []);
  return list.filter(r => r && r.name && STORE_LABELS[r.source]).map(r => ({
    ...r, store: STORE_LABELS[r.source], price: r.price || null,
    nameKey: r.nameKey || normalizeGameName(r.name),
    genres: genreNames(r.genres),
    onSale: bool(r.price && r.price.discountPercent > 0) }));
}
const realDiscount = r => bool(r.price && r.price.discountPercent > 0
  && r.price.final < r.price.initial);
// Promoções multi-loja: só desconto REAL da fonte, maior primeiro,
// sem duplicar o mesmo jogo na mesma loja.
function collectPromotions(input, opts = {}) {
  const byKey = new Map();
  for (const r of flattenResults(input)) {
    if (!realDiscount(r)) continue;
    const k = `${r.source}:${r.nameKey}`, prev = byKey.get(k);
    if (!prev || r.price.discountPercent > prev.price.discountPercent
      || (r.price.discountPercent === prev.price.discountPercent
        && r.price.final < prev.price.final)) byKey.set(k, r);
  }
  return [...byKey.values()].sort((a, b) =>
    b.price.discountPercent - a.price.discountPercent
    || a.price.final - b.price.final
    || a.name.localeCompare(b.name, 'pt-BR')).slice(0, opts.limit || 24);
}
const emptyOffer = source => ({ source, store: STORE_LABELS[source], id: '',
  url: '', price: null, onSale: false, available: false, isBest: false });
// Mesmo jogo em cada loja, lado a lado: offers sempre com as 3 lojas
// (available:false/price:null = loja sem o jogo; price:null = tem mas
// não informou). bestPrice só compara mesma moeda (prefere BRL);
// moedas misturadas sem BRL = null honesto.
function groupPricesByGame(input, opts = {}) {
  const groups = new Map();
  for (const r of flattenResults(input)) {
    if (!r.nameKey) continue;
    let g = groups.get(r.nameKey);
    if (!g) groups.set(r.nameKey, g = { nameKey: r.nameKey, name: r.name,
      cover: '', hero: '', genres: [], bySource: {} });
    g.cover = g.cover || r.cover || ''; g.hero = g.hero || r.hero || '';
    g.genres = genreNames([...g.genres, ...r.genres]);
    const prev = g.bySource[r.source];
    if (!prev || (r.price && (!prev.price || r.price.final < prev.price.final))) {
      g.bySource[r.source] = r; // na mesma loja fica a oferta com preço
    }
  }
  const out = [...groups.values()].map(g => {
    const offers = STORE_ORDER.map(source => {
      const r = g.bySource[source];
      return r ? { source, store: STORE_LABELS[source], id: r.id || '',
        url: r.url || '', price: r.price, onSale: r.onSale,
        available: true, isBest: false } : emptyOffer(source);
    });
    const priced = offers.filter(o => o.price);
    const currencies = [...new Set(priced.map(o => o.price.currency))];
    const currency = currencies.includes('BRL') ? 'BRL'
      : currencies.length === 1 ? currencies[0] : null;
    const comparable = currency ? priced.filter(o => o.price.currency === currency) : [];
    const best = comparable.length
      ? comparable.reduce((a, b) => (b.price.final < a.price.final ? b : a)) : null;
    if (best) best.isBest = true;
    offers.sort((a, b) => (a.price ? 0 : 1) - (b.price ? 0 : 1)
      || (a.price && b.price ? a.price.final - b.price.final : 0)
      || STORE_ORDER.indexOf(a.source) - STORE_ORDER.indexOf(b.source));
    return { nameKey: g.nameKey, name: g.name, cover: g.cover, hero: g.hero,
      genres: g.genres, offers,
      bestPrice: best ? { source: best.source, store: best.store, price: best.price } : null,
      storeCount: offers.filter(o => o.available).length,
      pricedCount: priced.length };
  });
  return opts.limit ? out.slice(0, opts.limit) : out;
}
// Preços de UM jogo pelo nome (grupo vazio honesto se ninguém tem).
function comparePrices(name, input) {
  const key = normalizeGameName(name);
  return groupPricesByGame(input).find(g => g.nameKey === key)
    || { nameKey: key, name: str(name), cover: '', hero: '', genres: [],
      offers: STORE_ORDER.map(emptyOffer), bestPrice: null,
      storeCount: 0, pricedCount: 0 };
}
// Afinidade por gênero: jogo pesa 1 + log das horas (+1 favorito).
function genreAffinity(library) {
  const byKey = new Map();
  for (const g of library || []) {
    if (!g || !g.name) continue;
    const minutes = num(g.playtimeMinutes ?? g.accountPlaytimeMinutes
      ?? (g.playtimeSeconds ? g.playtimeSeconds / 60 : 0)) || 0;
    const weight = 1 + Math.log10(1 + minutes / 60) + (g.favorite ? 1 : 0);
    for (const genre of genreNames(g.genres)) {
      const key = normalizeGameName(genre);
      const a = byKey.get(key) || { genre, key, weight: 0, games: 0 };
      a.weight += weight; a.games += 1; byKey.set(key, a);
    }
  }
  return [...byKey.values()].map(a => ({ ...a, weight: round(a.weight * 100) / 100 }))
    .sort((a, b) => b.weight - a.weight);
}
// Recomendados: destaques pontuados pelos gêneros jogados (+ desconto
// real + posição no destaque); já na biblioteca sai (excludeOwned).
// Sem gênero em nenhum lado sobra destaque/promoção, motivo explícito.
function recommendGames(input = {}, opts = {}) {
  const library = input.library || [];
  const candidates = flattenResults(input.highlights || input.results || []);
  const affinity = new Map(genreAffinity(library).map(a => [a.key, a]));
  const owned = new Set(compactList(library.map(g => normalizeGameName(g && g.name))));
  const out = [];
  groupPricesByGame(candidates).forEach((group, idx) => {
    if (opts.excludeOwned !== false && owned.has(group.nameKey)) return;
    const matched = compactList(group.genres
      .map(genre => affinity.get(normalizeGameName(genre))))
      .sort((a, b) => b.weight - a.weight);
    const sale = group.offers.filter(o => realDiscount(o))
      .sort((a, b) => b.price.discountPercent - a.price.discountPercent)[0];
    const reasons = [];
    if (matched.length) reasons.push(`Porque você joga ${matched[0].genre}`);
    if (sale) reasons.push(`-${sale.price.discountPercent}% na ${sale.store}`);
    if (!reasons.length) {
      const first = group.offers.find(o => o.available);
      if (first) reasons.push(`Destaque da ${first.store}`);
    }
    const rep = candidates.filter(r => r.nameKey === group.nameKey)
      .sort((a, b) => (a.price ? 0 : 1) - (b.price ? 0 : 1)
        || (a.price && b.price ? a.price.final - b.price.final : 0))[0];
    if (!rep) return;
    const score = matched.reduce((sum, a) => sum + a.weight * 10, 0)
      + (sale ? sale.price.discountPercent / 10 : 0)
      + Math.max(0, 5 - idx * 0.25);
    out.push({ ...rep, genres: group.genres, offers: group.offers,
      bestPrice: group.bestPrice, matchedGenres: matched.map(a => a.genre),
      reasons, score: round(score * 100) / 100 });
  });
  return out.sort((a, b) => b.score - a.score
    || a.name.localeCompare(b.name, 'pt-BR')).slice(0, opts.limit || 12);
}
// Destaques Steam (featuredcategories público, preço em centavos).
function parseSteamFeatured(json) {
  const out = [], seen = new Set();
  for (const section of ['specials', 'top_sellers', 'new_releases']) {
    const items = json && json[section] && json[section].items;
    if (!isArr(items)) continue;
    for (const it of items) {
      const appid = strTrim(it && it.id);
      if (!/^\d+$/.test(appid) || !it.name || seen.has(appid)) continue;
      if (it.type && it.type !== 0 && it.type !== 'app') continue;
      seen.add(appid);
      const art = steamCoverUrls(appid, { tinyImage: it.small_capsule_image });
      const p = it.final_price == null ? null : money(it.currency,
        it.final_price / 100, (it.original_price ?? it.final_price) / 100);
      if (p && num(it.discount_percent) > 0) p.discountPercent = num(it.discount_percent);
      out.push(result({ id: `steam:${appid}`, source: 'steam', appid,
        name: txt(it.name), genres: it.genres, cover: art.cover,
        hero: it.large_capsule_image || art.hero,
        header: it.header_image || art.header, icon: art.icon, price: p,
        highlight: section, url: `${STEAM_STORE}/app/${appid}/` }));
      if (out.length >= LIMIT * 2) return out;
    }
  }
  return out;
}
// Destaques das 3 lojas (mesmas respostas públicas; Epic/GOG sem termo
// = vitrine). {results, errors, promotions, priceGroups} p/ a Loja.
async function fetchCatalogHighlights(fetchJson) {
  const { get, run, errors } = sourceRunner(fetchJson);
  const [steam, epic, gog] = await Promise.all([
    run('steam', 'Steam', async () => parseSteamFeatured(await get(
      `${STEAM_STORE}/api/featuredcategories/?cc=br&l=portuguese`))),
    epicRun(run, get, ''),
    run('gog', 'GOG', async () => parseGogSearch(await get(
      'https://catalog.gog.com/v1/catalog?limit=' + LIMIT
      + '&order=desc%3Ascore&productType=in%3Agame'
      + '&locale=pt-BR&currencyCode=BRL&countryCode=BR'))),
  ]);
  const results = [...steam, ...epic, ...gog];
  return { results, errors, promotions: collectPromotions(results),
    priceGroups: groupPricesByGame(results) };
}
// Vitrine completa numa chamada pura p/ main/renderer.
function buildStorefront(input = {}, opts = {}) {
  const highlights = input.highlights || input.results || [];
  return { promotions: collectPromotions(highlights, opts),
    recommended: recommendGames({ library: input.library || [], highlights }, opts),
    priceGroups: groupPricesByGame(highlights, opts),
    errors: input.errors || (highlights && highlights.errors) || {} };
}

module.exports = { searchCatalog, parseSteamSearch, parseSteamPrices,
  parseEpicSearch, parseGogSearch, parseGogPrice, epicCatalogSearchRequest,
  STORE_LABELS, normalizeGameName, collectPromotions, groupPricesByGame,
  comparePrices, genreAffinity, recommendGames, parseSteamFeatured,
  fetchCatalogHighlights, buildStorefront };
