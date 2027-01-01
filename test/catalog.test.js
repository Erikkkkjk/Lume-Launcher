const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { searchCatalog, parseSteamSearch, parseEpicSearch, parseGogSearch,
  parseGogPrice } = require('../src/lib/catalog');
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
