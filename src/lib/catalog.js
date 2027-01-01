// Catálogo estilo GOG Galaxy (v0.5.2): busca pública sem chave nas
// três lojas (Steam storesearch + appdetails price_overview, Epic
// GraphQL searchStore com price, GOG catalog). Preço SÓ quando a fonte
// traz — sem preço na resposta, price=null, nunca número inventado.
// Parsers puros + orquestração com fetchJson injetado pelo main
// (fetchJson(url, opts, timeoutMs) -> {ok, status, json}).
const { steamCoverUrls } = require('./games');
const { epicKeyImagesToArt, gogCatalogUrl, cleanArtSearchName, EPIC_SEARCH_QUERY, EPIC_GRAPHQL_URL } = require('./art');
const { strTrim, str, errWith, enc, round, bool, entries, STEAM_STORE, steamSearchUrl, steamAppDetailsUrl } = require('./text');

const LIMIT = 8; // por fonte; a UI mostra o conjunto
const money = (currency, final, initial, formatted) => {
  if (final == null || Number.isNaN(Number(final))) return null;
  const f = Number(final), i = initial == null ? f : Number(initial);
  return { currency: currency || 'BRL', final: f, initial: i,
    discountPercent: i > 0 && f < i ? round((1 - f / i) * 100) : 0,
    formatted: formatted || (f === 0 ? 'Grátis'
      : (currency === 'BRL' ? `R$ ${f.toFixed(2).replace('.', ',')}` : '')) };
};
const result = (r) => ({ ...r, onSale: bool(r.price && r.price.discountPercent > 0) });

// ---------- Steam ----------
function parseSteamSearch(json) {
  const items = (json && Array.isArray(json.items)) ? json.items : [];
  const out = [];
  for (const it of items) {
    const appid = strTrim((it && it.id));
    if (!/^\d+$/.test(appid) || !it.name) continue;
    if (it.type && it.type !== 'app') continue; // DLC fora do catálogo
    if (it.platforms && it.platforms.windows === false) continue;
    const art = steamCoverUrls(appid, { tinyImage: it.tiny_image });
    // storesearch com cc=BR às vezes já traz price (centavos).
    const p = it.price && typeof it.price === 'object'
      ? money(it.price.currency, it.price.final / 100, it.price.initial / 100)
      : null;
    out.push(result({ id: `steam:${appid}`, source: 'steam', appid,
      name: String(it.name), cover: art.cover, hero: art.hero,
      header: art.header, icon: art.icon, price: p,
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
      if (Number(po.discount_percent) > 0) p.discountPercent = Number(po.discount_percent);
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
    body: JSON.stringify({ query: EPIC_CATALOG_QUERY,
      variables: { k: cleanArtSearchName(query) } }) };
}
function parseEpicSearch(json) {
  const elements = json && json.data && json.data.Catalog
    && json.data.Catalog.searchStore && json.data.Catalog.searchStore.elements;
  if (!Array.isArray(elements)) return null; // formato inesperado
  const out = [];
  for (const el of elements) {
    if (!el || !el.title || !el.id) continue;
    const cats = (el.categories || []).map(c => str(c.path));
    if (cats.some(c => /^(addons|dlc)/.test(c))
      || /^(ADD_ON|DLC)$/i.test(str(el.offerType))) continue;
    const art = epicKeyImagesToArt(el.keyImages, el.title);
    const tp = el.price && el.price.totalPrice;
    // discountPrice/originalPrice vêm em centavos; fmtPrice já formatado.
    const p = tp ? money(tp.currencyCode, tp.discountPrice / 100,
      tp.originalPrice / 100,
      (el.price.fmtPrice && el.price.fmtPrice.discountPrice) || '') : null;
    const slug = str(el.productSlug || el.urlSlug).replace(/\/home$/, '');
    const first = kind => (art[kind] || [])[0] || '';
    out.push(result({ id: `epic:${el.namespace || ''}:${el.id}`, source: 'epic',
      namespace: str(el.namespace), offerId: String(el.id),
      name: String(el.title),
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
  if (!price || typeof price !== 'object') return null;
  const num = v => {
    if (typeof v === 'number') return v;
    let s = str(v);
    // "R$ 1.299,99" (pt) x "19.99" (embed): vírgula decide o formato.
    s = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
    const m = s.match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : null;
  };
  // embed: {amount, baseAmount, finalAmount, discountPercentage, symbol}
  if (price.finalAmount != null || price.amount != null) {
    const amount = num(price.finalAmount ?? price.amount);
    const base = num(price.baseAmount ?? price.finalAmount ?? price.amount);
    const r = money(price.currency || 'BRL', amount, base,
      typeof price.final === 'string' ? price.final : '');
    if (r && Number(price.discountPercentage) > 0) {
      r.discountPercent = Number(price.discountPercentage);
    }
    return r;
  }
  // catalog v1: {final: "R$ 24,99", base: "R$ 49,99", discount: "-50%"}
  if (price.final != null) {
    const r = money(price.currency || 'BRL', num(price.final),
      num(price.base ?? price.final),
      typeof price.final === 'string' && /[A-Za-z$€]/.test(price.final) ? price.final : '');
    const d = num(price.discount);
    if (r && d) r.discountPercent = Math.abs(d);
    return r;
  }
  return null;
}
function parseGogSearch(json) {
  const products = json && (json.products
    || (json._embedded && json._embedded.products));
  if (!Array.isArray(products)) return null;
  const out = [];
  for (const p of products) {
    if (!p || !p.title || (p.productType && p.productType !== 'game')) continue;
    out.push(result({ id: `gog:${p.id || p.slug}`, source: 'gog',
      gogId: str(p.id), slug: str(p.slug),
      name: String(p.title),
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
  const errors = {};
  const run = async (key, label, fn) => {
    try {
      const r = await fn();
      if (r == null) throw new Error('formato');
      return r;
    } catch (e) {
      errors[key] = e && e.status
        ? `${label} respondeu HTTP ${e.status} na busca.`
        : `Não consegui buscar na ${label} agora.`;
      return [];
    }
  };
  const get = async (url, opts) => {
    const { ok, status, json } = await fetchJson(url, opts || {}, 12000);
    if (!ok) throw errWith('http', { status });
    return json;
  };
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
    run('epic', 'Epic', async () => {
      const req = epicCatalogSearchRequest(q);
      const json = await get(req.url, { method: req.method,
        headers: req.headers, body: req.body });
      return parseEpicSearch(json);
    }),
    run('gog', 'GOG', async () => parseGogSearch(await get(
      `${gogCatalogUrl(q, { limit: LIMIT })}&locale=pt-BR&currencyCode=BRL&countryCode=BR`))),
  ]);
  // Promoções primeiro dentro de cada fonte já é ordem da loja; aqui só
  // junta mantendo a relevância de cada fonte (Steam, Epic, GOG).
  return { results: [...steam, ...epic, ...gog], errors };
}

module.exports = { searchCatalog, parseSteamSearch, parseSteamPrices,
  parseEpicSearch, parseGogSearch, parseGogPrice, epicCatalogSearchRequest };
