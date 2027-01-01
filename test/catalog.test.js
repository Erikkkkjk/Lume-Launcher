const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { searchCatalog, parseSteamSearch, parseEpicSearch, parseGogSearch,
  parseGogPrice, normalizeGameName, collectPromotions, groupPricesByGame,
  comparePrices, genreAffinity, recommendGames, parseSteamFeatured,
  fetchCatalogHighlights, buildStorefront } = require('../src/lib/catalog');
const fx = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

test('catálogo Steam: preço do storesearch, DLC e sem-Windows fora', () => {
  const [g] = parseSteamSearch(fx('catalog-steam-search.json'));
  assert.equal(parseSteamSearch(fx('catalog-steam-search.json')).length, 1);
  assert.equal(g.id, 'steam:1145360');
  assert.equal(g.source, 'steam');
  assert.equal(g.appid, '1145360');
  assert.deepEqual(g.price, { currency: 'BRL', final: 24.99, initial: 49.99,
    discountPercent: 50, formatted: 'R$ 24,99' });
  assert.equal(g.onSale, true);
  assert.match(g.cover, /1145360/);
  assert.equal(g.url, 'https://store.steampowered.com/app/1145360/');
});
test('catálogo Epic: preço formatado da fonte; sem preço = null', () => {
  const [hades, sem] = parseEpicSearch(fx('catalog-epic-search.json'));
  assert.equal(hades.namespace, 'min');
  assert.equal(hades.offerId, 'offer-hades');
  assert.equal(hades.price.final, 19.99);
  assert.equal(hades.price.formatted, 'R$ 19,99');
  assert.equal(hades.onSale, true);
  assert.match(hades.cover, /tall/);
  assert.equal(sem.price, null);
  assert.equal(sem.onSale, false);
  // Fixture antiga (arte) não traz preço: nunca inventa.
  assert.equal(parseEpicSearch(fx('epic-graphql-search.json'))[0].price, null);
});
test('catálogo GOG: preço pt-BR e formatos conhecidos; sem preço = null', () => {
  const [hades, sem] = parseGogSearch(fx('catalog-gog-search.json'));
  assert.equal(hades.price.final, 24.99);
  assert.equal(hades.price.initial, 49.99);
  assert.equal(hades.price.discountPercent, 50);
  assert.equal(sem.price, null);
  assert.equal(parseGogSearch(fx('gog-catalog.json'))[0].price, null);
  // Formato embed {finalAmount, baseAmount, discountPercentage}.
  const embed = parseGogPrice({ price: { finalAmount: '19.99', baseAmount: '39.99',
    discountPercentage: 50, currency: 'BRL' } });
  assert.equal(embed.final, 19.99);
  assert.equal(embed.discountPercent, 50);
  assert.equal(parseGogPrice({ price: { final: 'sem número' } }), null);
  assert.equal(parseGogPrice({}), null);
});
test('searchCatalog: junta as três fontes e preço completo da Steam', async () => {
  const fetchJson = async url => {
    if (url.includes('storesearch')) return { ok: true, status: 200, json: fx('catalog-steam-search.json') };
    if (url.includes('appdetails')) return { ok: true, status: 200, json: fx('catalog-steam-prices.json') };
    if (url.includes('epicgames')) return { ok: true, status: 200, json: fx('catalog-epic-search.json') };
    return { ok: true, status: 200, json: fx('catalog-gog-search.json') };
  };
  const { results, errors } = await searchCatalog('hades', fetchJson);
  assert.deepEqual(errors, {});
  assert.deepEqual(results.map(r => r.source), ['steam', 'epic', 'epic', 'gog', 'gog']);
  assert.equal(results[0].price.formatted, 'R$ 24,99');
  for (const r of results) {
    for (const k of ['id', 'source', 'name', 'cover', 'hero', 'header', 'icon', 'price', 'onSale', 'url']) {
      assert.ok(k in r, `${r.id} sem ${k}`);
    }
  }
});
test('searchCatalog: fonte que falha vira errors[chave], outras seguem', async () => {
  const fetchJson = async url => {
    if (url.includes('epicgames')) return { ok: false, status: 503, json: null };
    if (url.includes('storesearch')) return { ok: true, status: 200, json: fx('catalog-steam-search.json') };
    if (url.includes('appdetails')) throw new Error('rede');
    throw new Error('rede');
  };
  const { results, errors } = await searchCatalog('hades', fetchJson);
  assert.equal(results.length, 1); // Steam fica, mesmo sem appdetails
  assert.equal(results[0].price.final, 24.99);
  assert.match(errors.epic, /HTTP 503/);
  assert.match(errors.gog, /GOG/);
  assert.equal(errors.steam, undefined);
  assert.deepEqual(await searchCatalog('h', fetchJson), { results: [], errors: {} });
});

// ---------- v0.5.3: promoções, preços lado a lado, recomendados ----------
test('normalizeGameName: mesma base entre lojas, sequência não mistura', () => {
  assert.equal(normalizeGameName('Hades™'), 'hades');
  assert.equal(normalizeGameName('The Witcher 3: Wild Hunt - Complete Edition'),
    normalizeGameName('the witcher 3 wild hunt'));
  assert.notEqual(normalizeGameName('Hades'), normalizeGameName('Hades II'));
  assert.equal(normalizeGameName('Ação & Aventura'), 'acao e aventura');
});
test('collectPromotions: desconto real multi-loja, loja nomeada, sem falsa', () => {
  const promos = collectPromotions(fx('catalog-highlights.json'));
  // Promo Falsa (90% mas final == inicial) e preço cheio ficam fora.
  // Empate de desconto: mais barato primeiro.
  assert.deepEqual(promos.map(r => `${r.store}:${r.price.discountPercent}`),
    ['Epic:50', 'Steam:50', 'GOG:40']);
  assert.equal(promos[0].price.final, 19.99); // preço da própria fonte
  assert.equal(promos[1].price.final, 24.99);
  assert.ok(promos.every(r => r.onSale && r.nameKey === 'hades'));
});
test('groupPricesByGame/comparePrices: 3 lojas lado a lado, null honesto', () => {
  const groups = groupPricesByGame(fx('catalog-highlights.json'));
  const hades = groups.find(g => g.nameKey === 'hades');
  assert.equal(hades.storeCount, 3);
  assert.equal(hades.pricedCount, 3);
  assert.deepEqual(hades.offers.map(o => o.store), ['Epic', 'Steam', 'GOG']);
  assert.deepEqual(hades.offers.map(o => o.price.final), [19.99, 24.99, 29.99]);
  assert.equal(hades.bestPrice.store, 'Epic');
  assert.equal(hades.offers[0].isBest, true);
  assert.deepEqual(hades.genres, ['Ação', 'Indie']);
  // Jogo só numa loja: outras entram available:false + price:null.
  const celeste = comparePrices('Celeste', fx('catalog-highlights.json'));
  assert.equal(celeste.storeCount, 1);
  assert.equal(celeste.bestPrice, null); // tem na Epic, mas sem preço
  const epic = celeste.offers.find(o => o.source === 'epic');
  assert.equal(epic.available, true);
  assert.equal(epic.price, null);
  for (const o of celeste.offers.filter(o => o.source !== 'epic')) {
    assert.equal(o.available, false);
    assert.equal(o.price, null);
    assert.equal(o.url, '');
  }
  const nada = comparePrices('Jogo Inexistente', fx('catalog-highlights.json'));
  assert.equal(nada.storeCount, 0);
  assert.equal(nada.offers.length, 3);
});
test('recommendGames: gênero jogado pontua, biblioteca sai, motivo claro', () => {
  const library = [
    { name: 'Dead Cells', genres: ['Ação', 'Indie'], accountPlaytimeMinutes: 6000 },
    { name: 'Hollow Knight', genres: ['Ação'], playtimeSeconds: 3600 * 20 },
  ];
  const affinity = genreAffinity(library);
  assert.equal(affinity[0].genre, 'Ação');
  assert.equal(affinity[0].games, 2);
  const recs = recommendGames({ library, highlights: fx('catalog-highlights.json') });
  assert.ok(!recs.some(r => r.nameKey === 'hollow knight')); // já tem
  assert.equal(recs[0].nameKey, 'hades');
  assert.deepEqual(recs[0].matchedGenres, ['Ação', 'Indie']);
  assert.match(recs[0].reasons[0], /Porque você joga Ação/);
  assert.match(recs[0].reasons[1], /-50% na (Steam|Epic)/);
  assert.equal(recs[0].bestPrice.store, 'Epic');
  assert.equal(recs[0].offers.length, 3);
  // Sem biblioteca/gênero: destaque/promoção, sem afinidade inventada.
  const semBib = recommendGames({ library: [], highlights: fx('catalog-highlights.json') });
  assert.ok(semBib.length > 0);
  assert.ok(semBib.every(r => r.matchedGenres.length === 0 && r.reasons.length > 0));
});
test('parseSteamFeatured + fetchCatalogHighlights + buildStorefront', async () => {
  const featured = parseSteamFeatured(fx('catalog-featured-steam.json'));
  assert.deepEqual(featured.map(r => r.name),
    ['Hades', 'Hollow Knight', 'Sem Preço Ainda']); // DLC fora, sem duplicar
  assert.equal(featured[0].highlight, 'specials');
  assert.equal(featured[0].price.final, 24.99);
  assert.equal(featured[0].store, 'Steam');
  assert.equal(featured[2].price, null);
  const fetchJson = async url => {
    if (url.includes('featuredcategories')) return { ok: true, status: 200, json: fx('catalog-featured-steam.json') };
    if (url.includes('epicgames')) return { ok: true, status: 200, json: fx('catalog-epic-search.json') };
    return { ok: false, status: 503, json: null }; // GOG fora: outras seguem
  };
  const highlights = await fetchCatalogHighlights(fetchJson);
  assert.match(highlights.errors.gog, /HTTP 503/);
  assert.ok(highlights.promotions.length >= 2);
  assert.ok(highlights.priceGroups.some(g => g.nameKey === 'hades'
    && g.bestPrice.store === 'Epic'));
  const front = buildStorefront({ library: [], highlights });
  assert.deepEqual(Object.keys(front).sort(),
    ['errors', 'priceGroups', 'promotions', 'recommended']);
  assert.match(front.errors.gog, /GOG/);
});
test('gêneros só quando a fonte traz (Epic tags / GOG genres)', () => {
  const epic = parseEpicSearch({ data: { Catalog: { searchStore: { elements: [
    { title: 'X', id: '1', namespace: 'n', categories: [{ path: 'games' }],
      tags: [{ name: 'Roguelike' }], keyImages: [] }] } } } });
  assert.deepEqual(epic[0].genres, ['Roguelike']);
  assert.equal(epic[0].store, 'Epic');
  const gog = parseGogSearch({ products: [{ id: '1', title: 'Y',
    productType: 'game', genres: [{ name: 'RPG' }, 'Ação'] }] });
  assert.deepEqual(gog[0].genres, ['RPG', 'Ação']);
  assert.deepEqual(parseSteamSearch(fx('catalog-steam-search.json'))[0].genres, []);
});
