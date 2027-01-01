const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseSteamAppDetails, parseRequirementsText, fetchGameDetails } =
  require('../src/lib/details');
const fx = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

test('detalhes: descrição limpa, screenshots, gêneros e requisitos PT', () => {
  const d = parseSteamAppDetails(fx('steam-appdetails-hades.json'), '1145360');
  assert.equal(d.appid, '1145360');
  assert.equal(d.name, 'Hades');
  assert.equal(d.shortDescription, 'Desafie o deus dos mortos & escape do Submundo.');
  assert.equal(d.description, 'Primeiro parágrafo.\nSegundo parágrafo com "aspas".');
  assert.deepEqual(d.developers, ['Supergiant Games']);
  assert.equal(d.releaseDate, '17 de set. de 2020');
  assert.deepEqual(d.genres, ['Ação', 'Indie']);
  assert.deepEqual(d.categories, ['Um jogador', 'Conquistas Steam']);
  assert.equal(d.screenshots.length, 2);
  assert.match(d.screenshots[0], /1920x1080/);
  assert.match(d.header, /header\.jpg/);
  assert.match(d.background, /page_bg_raw/);
  assert.equal(d.sizeBytes, null); // appdetails não trouxe: não inventa
  assert.equal(d.requirements.minimum.ramGB, 4);
  assert.equal(d.requirements.minimum.storageGB, 15);
  assert.equal(d.requirements.minimum.os, 'Windows 7 SP1 64-bit');
  assert.equal(d.requirements.recommended.cpu, 'Intel Core i5-8400 / AMD Ryzen 5 3600');
  assert.equal(d.requirements.recommended.gpu, 'NVIDIA GeForce GTX 1060 / AMD Radeon RX 580');
  assert.equal(d.requirements.recommended.ramGB, 8);
});
test('detalhes: sem requisitos/screenshots vira vazio honesto; sem success = null', () => {
  const d = parseSteamAppDetails(fx('steam-appdetails-sem-requisitos.json'), 999003);
  assert.deepEqual(d.screenshots, []);
  assert.equal(d.requirements.minimum.ramGB, null);
  assert.equal(d.requirements.minimum.raw, '');
  assert.equal(d.requirements.recommended, null);
  assert.equal(parseSteamAppDetails({ 1: { success: false } }, '1'), null);
  assert.equal(parseSteamAppDetails(null, '1'), null);
});
test('parseRequirementsText: inglês, MB e texto vazio', () => {
  const r = parseRequirementsText('<strong>Minimum:</strong><br><ul>'
    + '<li><strong>OS:</strong> Windows 10 64-bit</li>'
    + '<li><strong>Processor:</strong> Intel Core i5-8400</li>'
    + '<li><strong>Memory:</strong> 8192 MB RAM</li>'
    + '<li><strong>Graphics:</strong> GeForce GTX 1060</li>'
    + '<li><strong>Storage:</strong> 50 GB available space</li></ul>');
  assert.equal(r.ramGB, 8);
  assert.equal(r.storageGB, 50);
  assert.equal(r.cpu, 'Intel Core i5-8400');
  assert.match(r.raw, /Storage: 50 GB/);
  assert.equal(parseRequirementsText(''), null);
  assert.equal(parseRequirementsText([]), null);
  assert.equal(parseRequirementsText(null), null);
});
test('fetchGameDetails: appid direto, busca por nome e sem match', async () => {
  const calls = [];
  const fetchJson = async url => {
    calls.push(url);
    if (url.includes('appdetails')) return { ok: true, status: 200, json: fx('steam-appdetails-hades.json') };
    return { ok: true, status: 200, json: { items: [
      { id: 999001, name: 'Outro Jogo', type: 'app' },
      { id: 1145360, name: 'Hades', type: 'app' }] } };
  };
  const direto = await fetchGameDetails({ appid: '1145360', name: 'Hades' }, fetchJson);
  assert.equal(direto.details.name, 'Hades');
  assert.equal(direto.reason, null);
  assert.equal(calls.length, 1);
  const porNome = await fetchGameDetails({ name: 'Hades' }, fetchJson);
  assert.equal(porNome.details.appid, '1145360');
  const semMatch = await fetchGameDetails({ name: 'Jogo Que Não Existe Zzz' },
    async () => ({ ok: true, status: 200, json: { items: [{ id: 1, name: 'Hades', type: 'app' }] } }));
  assert.equal(semMatch.details, null);
  assert.match(semMatch.reason, /Não achei/);
  const http = await fetchGameDetails({ appid: '1145360' },
    async () => ({ ok: false, status: 500, json: null }));
  assert.equal(http.details, null);
  assert.match(http.reason, /HTTP 500/);
  assert.match((await fetchGameDetails({}, fetchJson)).reason, /Sem nome/);
});
