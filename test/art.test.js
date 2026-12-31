const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const A = require('../src/lib/art');
const G = require('../src/lib/games');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');
const fxj = n => JSON.parse(fx(n));

test('nome limpo: CamelCase, edição, ano e versão saem', () => {
  assert.equal(A.cleanArtSearchName('MoonSweepers'), 'Moon Sweepers');
  assert.equal(A.cleanArtSearchName('The Witcher 3: Wild Hunt — GOTY Edition'),
    'The Witcher 3: Wild Hunt');
  assert.equal(A.cleanArtSearchName('Hades (2020)'), 'Hades');
  assert.equal(A.cleanArtSearchName('ZenlessZoneZero v1.4.2'), 'Zenless Zone Zero');
  assert.equal(A.slugifyName('Zenless Zone Zero'), 'zenless-zone-zero');
  assert.ok(A.artSearchVariants('MoonSweepers').includes('Moon Sweepers'));
});

test('match de nome: exato, sem espaços, sigla e rejeição', () => {
  assert.equal(A.nameMatchScore('MoonSweepers', 'Moon Sweepers'), 1);
  assert.ok(A.nameMatchScore('ZZZ', 'Zenless Zone Zero') >= 0.95);
  assert.ok(A.nameMatchScore('Hades', 'Ultimate ADOM - Caverns of Chaos') < 0.85);
  assert.ok(A.nameMatchScore('Hades', 'Hades II') >= 0.85); // prefixo: loja ordena
});

test('validação: proporção, tamanho mínimo, lixo e sprite', () => {
  const cover = { url: 'https://cdn.example.com/game/library_600x900.jpg' };
  assert.equal(A.validateArtCandidate(cover, 'cover').ok, true);
  assert.equal(A.validateArtCandidate(cover, 'hero').ok, false); // retrato ≠ banner
  assert.equal(A.validateArtCandidate(
    { url: 'https://cdn.example.com/wide-1920x1080.jpg' }, 'hero').ok, true);
  assert.equal(A.validateArtCandidate(
    { url: 'https://cdn.example.com/icon-400x400.png' }, 'icon').ok, true);
  // thumb minúsculo e sprite reprovam mesmo com proporção certa
  assert.equal(A.validateArtCandidate(
    { url: 'https://cdn.example.com/cover-120x180.jpg' }, 'cover').ok, false);
  assert.equal(A.validateArtCandidate(
    { url: 'https://cdn.example.com/sprite-600x900.png' }, 'cover').ok, false);
  // domínio lixo e não-imagem
  assert.equal(A.validateArtCandidate(
    { url: 'https://i.pinimg.com/736x/cover-600x900.jpg' }, 'cover').ok, false);
  assert.equal(A.validateArtCandidate(
    { url: 'https://cdn.example.com/pagina.html' }, 'cover').ok, false);
  assert.deepEqual(A.extractUrlDims('https://x/y-1280x1420-a.png'),
    { width: 1280, height: 1420 });
  assert.deepEqual(A.extractUrlDims('https://x/y.jpg?w=650&h=366'),
    { width: 650, height: 366 });
});

test('Epic GraphQL: keyImages tipadas viram capa/ícone/hero/logo, DLC fora', () => {
  const hit = A.parseEpicGraphqlSearch(fxj('epic-graphql-search.json'), 'Hades');
  assert.equal(hit.source, 'epic');
  assert.match(hit.art.cover[0], /hades-tall/);
  assert.match(hit.art.icon[0], /hades-thumb/);
  assert.match(hit.art.hero[0], /hades-wide/);
  assert.match(hit.art.logo[0], /hades-logo/);
  assert.ok(!JSON.stringify(hit.art).includes('dlc'));
  assert.equal(A.parseEpicGraphqlSearch(fxj('epic-graphql-search.json'), 'Jogo Inventado'), null);
  assert.equal(A.parseEpicGraphqlSearch(null, 'Hades'), null);
  const req = A.epicGraphqlSearchRequest('MoonSweepers');
  assert.match(req.body, /Moon Sweepers/);
  assert.equal(req.method, 'POST');
});

test('Epic CMS por slug: classifica por proporção, ESRB fora, nome confere', () => {
  const hit = A.parseEpicCmsProduct(fxj('epic-cms-hades.json'), 'Hades');
  assert.match(hit.art.cover[0], /portrait-promo/);
  assert.match(hit.art.hero[0], /primarypromo|1920x1080/);
  assert.match(hit.art.logo[0], /hades-logo/);
  assert.ok(!JSON.stringify(hit.art).includes('esrb'));
  assert.equal(A.parseEpicCmsProduct(fxj('epic-cms-hades.json'), 'Outro Jogo'), null);
  assert.match(A.epicCmsUrls('Zenless Zone Zero')[0], /products\/zenless-zone-zero$/);
});

test('GOG catálogo: ignora ruído de relevância e DLC, mapeia os tipos', () => {
  const hit = A.parseGogCatalog(fxj('gog-catalog.json'), 'Hades');
  assert.equal(hit.name, 'Hades');
  assert.match(hit.art.cover[0], /hadesvertical/);
  assert.match(hit.art.hero[0], /hadesgalaxy/);
  assert.match(hit.art.logo[0], /hadeslogo/);
  assert.ok(hit.art.icon.length >= 1);
  assert.equal(A.parseGogCatalog({ products: [] }, 'Hades'), null);
  assert.match(A.gogCatalogUrl('MoonSweepers'), /like%3AMoon%20Sweepers/);
});

test('GOG embed (reserva): protocolo e sufixo pequeno tratados', () => {
  const hit = A.parseGogEmbed(fxj('gog-embed.json'), 'Hades');
  assert.match(hit.art.cover[0], /^https:\/\/images\.gog\.com\/hadesvertical0001\.jpg$/);
});

test('DDG images: relevância dura (lua cheia e pinterest fora)', () => {
  assert.equal(A.extractDdgVqd('x vqd="4-123456" y'), '4-123456');
  const hit = A.parseDdgImages(fxj('ddg-images.json'), 'MoonSweepers', 'cover');
  assert.equal(hit.art.cover.length, 1);
  assert.match(hit.art.cover[0], /steamstatic.*library_600x900/);
  assert.equal(A.parseDdgImages({ results: [] }, 'Hades'), null);
});

test('Bing images: parse do iusc, lixo fora, capa da Steam entra', () => {
  const hit = A.parseBingImages(fx('bing-images.html'), 'MoonSweepers', 'cover');
  assert.equal(hit.art.cover.length, 1);
  assert.match(hit.art.cover[0], /steamstatic/);
  assert.equal(A.parseBingImages('<html></html>', 'Hades'), null);
  assert.deepEqual(A.webArtQueries('MoonSweepers', 'cover')[0],
    'Moon Sweepers game cover art');
});

test('findGameArt: Steam sem hash → Epic completa; ordem das fontes', async () => {
  const calls = [];
  const fetchJson = async (url, opts) => {
    calls.push(url);
    if (url.includes('storesearch')) {
      return { ok: true, json: { items: [{ id: 1145360, name: 'Hades', type: 'app',
        tiny_image: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1145360/capsule_231x87.jpg' }] } };
    }
    if (url.includes('appdetails')) return { ok: true, json: {} };
    if (url.includes('epicgames.com/graphql')) {
      return { ok: true, json: fxj('epic-graphql-search.json') };
    }
    throw new Error('não devia chamar: ' + url);
  };
  const r = await A.findGameArt('Hades', { fetchJson });
  assert.equal(r.appid, '1145360');
  assert.deepEqual(r.sources, ['steam', 'epic']);
  assert.match(r.fields.cover, /steamstatic/); // Steam na frente
  assert.ok(r.fields.coverCandidates.some(u => /epicgames/.test(u))); // reserva Epic
  assert.ok(r.fields.iconCandidates.some(u => /hades-thumb/.test(u)));
  assert.ok(!calls.some(u => u.includes('gog') || u.includes('bing')));
});

test('findGameArt: sem Steam/Epic/GOG cai na web; falha total = vazio', async () => {
  const fetchJson = async url => {
    if (url.includes('storesearch')) return { ok: true, json: { items: [] } };
    if (url.includes('epicgames.com/graphql')) return { ok: false, status: 403, json: null, text: 'cf' };
    if (url.includes('store-content')) return { ok: false, status: 404, json: null, text: '' };
    if (url.includes('gog.com')) return { ok: true, json: { products: [] } };
    if (url.includes('duckduckgo.com/?')) return { ok: true, text: 'vqd="4-999"', json: null };
    if (url.includes('i.js')) return { ok: true, json: fxj('ddg-images.json') };
    if (url.includes('bing.com')) return { ok: true, text: fx('bing-images.html'), json: null };
    throw new Error('url inesperada: ' + url);
  };
  const r = await A.findGameArt('MoonSweepers', { fetchJson });
  assert.match(r.fields.cover, /steamstatic.*library_600x900/);
  assert.ok(r.sources.includes('web-ddg'));
  const none = await A.findGameArt('Jogo Inventado XYZ', {
    fetchJson: async () => ({ ok: true, json: { items: [], products: [] }, text: '' }) });
  assert.equal(none.fields.cover, '');
  assert.equal(A.artCacheEntryV3(none), null);
});

test('cache v3: hit sem appid vale, miss expira curto, v2 intacto', () => {
  const now = 1_000_000_000;
  const entry = A.artCacheEntryV3({ cleanName: 'Hades', appid: '',
    sources: ['epic'], complete: true,
    art: { cover: ['https://cdn1.epicgames.com/hades-tall.jpg'],
      icon: ['https://cdn1.epicgames.com/hades-thumb.jpg'],
      hero: ['https://cdn1.epicgames.com/hades-wide.jpg'], logo: [], header: [] } }, now);
  assert.equal(G.artCacheState(entry, now).status, 'hit');
  assert.equal(G.artCacheState(entry, now).shouldRetry, false);
  assert.equal(G.artCacheState(entry, now + 31 * 24 * 3600 * 1000).shouldRetry, true);
  assert.match(A.artFromCacheEntry(entry).cover, /hades-tall/);
  // incompleto (sem capa) retenta
  const partial = { ...entry, art: { ...entry.art, cover: [] } };
  assert.equal(G.artCacheState(partial, now).status, 'incomplete');
  // miss v3: dentro das 6h não martela; depois retenta; force retenta já
  const miss = A.artMissEntry(now);
  assert.equal(G.artCacheState(miss, now + 3600 * 1000).shouldRetry, false);
  assert.equal(G.artCacheState(miss, now + 7 * 3600 * 1000).shouldRetry, true);
  assert.equal(G.artCacheState(miss, now, { force: true }).shouldRetry, true);
  // invalidação mantém miss não vencido e hit v3, derruba miss vencido
  const inv = G.invalidateFailedArtCache(
    { a: miss, b: entry, c: A.artMissEntry(now - 7 * 3600 * 1000) }, now);
  assert.ok(inv.cache.a && inv.cache.b && !inv.cache.c);
  // miss antigo sem expiração (v0.4.5) continua retentando na hora
  assert.equal(G.artCacheState({ missAt: now - 1000 }, now).shouldRetry, true);
  // merge não perde arte v3 nem ressuscita miss
  const merged = G.mergeArtCacheEntry(entry, { v: 2, appid: '1145360' }, now);
  assert.ok(merged.art.cover.length && !merged.missAt && merged.v === 3);
});

test('capa manual vence e nunca é sobrescrita', () => {
  const game = { name: 'Hades', cover: 'file:///C:/capas/hades.png',
    customCover: 'file:///C:/capas/hades.png' };
  A.applyArtToGame(game, { cover: 'https://cdn/steam.jpg',
    coverCandidates: ['https://cdn/steam.jpg'], icon: 'https://cdn/icon.jpg',
    iconCandidates: ['https://cdn/icon.jpg'] });
  assert.equal(game.cover, 'file:///C:/capas/hades.png');
  assert.equal(game.coverCandidates[0], 'file:///C:/capas/hades.png');
  assert.equal(game.icon, 'https://cdn/icon.jpg'); // resto entra normal
  const g2 = { name: 'Hades' };
  A.applyArtToGame(g2, { cover: 'https://cdn/steam.jpg',
    coverCandidates: ['https://cdn/steam.jpg'] },
    { customCover: 'file:///C:/capas/manual.jpg' });
  assert.equal(g2.cover, 'file:///C:/capas/manual.jpg');
});
