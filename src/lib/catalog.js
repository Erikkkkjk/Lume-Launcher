// ADIADO p/ v0.5.1 (não entra no pacote da v0.5.0: main/preload/UI do
// Descobrir foram removidos p/ caber no limite do payload; este arquivo
// fica no fonte, fora do asar — ver scripts/build-app.js).
// Catálogo estilo GOG Galaxy: busca pública sem chave nas
// três lojas já usadas p/ arte (Steam storesearch + appdetails
// price_overview, Epic GraphQL searchStore com price, GOG catalog).
// Preço SÓ quando a fonte traz — sem preço na resposta, price=null,
// nunca número inventado. Parsers puros + orquestração com fetchJson
// injetado (main passa o dele: Chromium primeiro, Node reserva).
const { steamCoverUrls } = require('./games');
const { epicKeyImagesToArt, gogCatalogUrl, cleanArtSearchName } = require('./art');

const LIMIT = 8; // por fonte; a UI mostra o conjunto
const money = (currency, final, initial, formatted) => {
  if (final == null || Number.isNaN(Number(final))) return null;
  const f = Number(final), i = initial == null ? f : Number(initial);
  return { currency: currency || 'BRL', final: f, initial: i,
    discountPercent: i > 0 && f < i ? Math.round((1 - f / i) * 100) : 0,
    formatted: formatted || (f === 0 ? 'Grátis' : '') };
};
const result = (r) => ({ ...r, onSale: Boolean(r.price && r.price.discountPercent > 0) });

// ---------- Steam ----------
function parseSteamSearch(json) {
  const items = (json && Array.isArray(json.items)) ? json.items : [];
  const out = [];
  for (const it of items) {
    const appid = String((it && it.id) || '').trim();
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
      url: `https://store.steampowered.com/app/${appid}/` }));
    if (out.length >= LIMIT) break;
  }
  return out;
}
// appdetails?appids=a,b,c&filters=price_overview (único filtro que a
// Steam aceita p/ vários appids de uma vez) -> { appid: price }.
function parseSteamPrices(json) {
  const out = {};
  for (const [appid, node] of Object.entries(json || {})) {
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
const EPIC_CATALOG_QUERY = 'query searchStoreQuery($keywords:String!,$count:Int,$country:String,$locale:String){Catalog{searchStore(keywords:$keywords,count:$count,category:"games/edition/base|bundles/games",country:$country,locale:$locale,sortBy:"relevancy",sortDir:"DESC"){elements{title id namespace offerType keyImages{type url} categories{path} productSlug urlSlug price(country:$country){totalPrice{discountPrice originalPrice currencyCode} fmtPrice(locale:$locale){discountPrice originalPrice}}}}}}';
function epicCatalogSearchRequest(query) {
  return { url: 'https://store.epicgames.com/graphql', method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: EPIC_CATALOG_QUERY, variables: {
      keywords: cleanArtSearchName(query), count: LIMIT,
      country: 'BR', locale: 'pt-BR' } }) };
}
function parseEpicSearch(json) {
  const elements = json && json.data && json.data.Catalog
    && json.data.Catalog.searchStore && json.data.Catalog.searchStore.elements;
  if (!Array.isArray(elements)) return null; // formato inesperado
  const out = [];
  for (const el of elements) {
    if (!el || !el.title || !el.id) continue;
    const cats = (el.categories || []).map(c => String(c.path || ''));
    if (cats.some(c => /^(addons|dlc)/.test(c))
      || /^(ADD_ON|DLC)$/i.test(String(el.offerType || ''))) continue;
    const art = epicKeyImagesToArt(el.keyImages, el.title);
    const tp = el.price && el.price.totalPrice;
    // discountPrice/originalPrice vêm em centavos; fmtPrice já formatado.
    const p = tp ? money(tp.currencyCode, tp.discountPrice / 100,
      tp.originalPrice / 100,
      (el.price.fmtPrice && el.price.fmtPrice.discountPrice) || '') : null;
    const slug = String(el.productSlug || el.urlSlug || '').replace(/\/home$/, '');
    out.push(result({ id: `epic:${el.namespace || ''}:${el.id}`, source: 'epic',
      namespace: String(el.namespace || ''), offerId: String(el.id),
      name: String(el.title),
      cover: (art.cover || [])[0] || '', hero: (art.hero || [])[0] || '',
      header: (art.header || [])[0] || '', icon: (art.icon || [])[0] || '',
      price: p,
      url: slug ? `https://store.epicgames.com/pt-BR/p/${slug}` : 'https://store.epicgames.com/pt-BR/' }));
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
    let s = String(v || '');
    // "R$ 1.299,99" (pt) x "19.99" (embed): vírgula decide o formato.
    s = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
    const m = s.match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : null;
  };
  // embed: {amount, baseAmount, finalAmount, discountPercentage, symbol}
  if (price.finalAmount != null || price.amount != null) {
    const fin = num(price.finalAmount ?? price.amount);
    const base = num(price.baseAmount ?? price.finalAmount ?? price.amount);
    const r = money(price.currency || 'BRL', fin, base,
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
      gogId: String(p.id || ''), slug: String(p.slug || ''),
      name: String(p.title),
      cover: p.coverVertical || '', hero: p.galaxyBackgroundImage || p.coverHorizontal || '',
      header: p.coverHorizontal || '', icon: p.logo || '',
      price: parseGogPrice(p),
      url: p.slug ? `https://www.gog.com/pt/game/${p.slug}` : 'https://www.gog.com/pt' }));
    if (out.length >= LIMIT) break;
  }
  return out;
}

// ---------- busca nas três fontes ----------
// Devolve {results, errors:[pt-BR]}. Fonte que falha não derruba as
// outras; erro entra em errors com o nome da loja.
async function searchCatalog(query, fetchJson) {
  const q = String(query || '').trim().slice(0, 80);
  if (q.length < 2) return { results: [], errors: [] };
  const errors = [];
  const run = async (label, fn) => {
    try {
      const r = await fn();
      if (r == null) throw new Error('formato');
      return r;
    } catch (e) {
      errors.push(e && e.status
        ? `${label} respondeu HTTP ${e.status} na busca.`
        : `Não consegui buscar na ${label} agora.`);
      return [];
    }
  };
  const get = async (url, opts) => {
    const { ok, status, json } = await fetchJson(url, opts || {}, 12000);
    if (!ok) throw Object.assign(new Error('http'), { status });
    return json;
  };
  const [steam, epic, gog] = await Promise.all([
    run('Steam', async () => {
      const json = await get('https://store.steampowered.com/api/storesearch/'
        + `?term=${encodeURIComponent(q)}&l=portuguese&cc=BR`);
      const list = parseSteamSearch(json);
      // Preço completo (com desconto) num pedido só p/ os appids achados.
      if (list.length) {
        try {
          const prices = parseSteamPrices(await get(
            'https://store.steampowered.com/api/appdetails?appids='
            + `${list.map(g => g.appid).join(',')}&filters=price_overview&cc=br&l=portuguese`));
          for (const g of list) {
            if (prices[g.appid]) { g.price = prices[g.appid]; g.onSale = g.price.discountPercent > 0; }
          }
        } catch { /* fica o preço do storesearch, se veio */ }
      }
      return list;
    }),
    run('Epic', async () => {
      const req = epicCatalogSearchRequest(q);
      const json = await get(req.url, { method: req.method,
        headers: req.headers, body: req.body });
      return parseEpicSearch(json);
    }),
    run('GOG', async () => parseGogSearch(await get(
      `${gogCatalogUrl(q, { limit: LIMIT })}&locale=pt-BR&currencyCode=BRL&countryCode=BR`))),
  ]);
  // Promoções primeiro dentro de cada fonte já é ordem da loja; aqui só
  // junta mantendo a relevância de cada fonte (Steam, Epic, GOG).
  return { results: [...steam, ...epic, ...gog], errors };
}

module.exports = { searchCatalog, parseSteamSearch, parseSteamPrices,
  parseEpicSearch, parseGogSearch, parseGogPrice, epicCatalogSearchRequest };
