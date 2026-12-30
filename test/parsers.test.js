const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseLibraryFolders, parseAppManifest, parseEpicManifest } = require('../src/lib/games');
const { parsePresentMonCsv, summarizeFrames, performanceTips } = require('../src/lib/fps');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');

test('libraryfolders.vdf: extrai caminhos', () => {
  assert.deepEqual(parseLibraryFolders(fx('libraryfolders.vdf')),
    ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
});
test('appmanifest: jogo Steam com capa e URI', () => {
  const g = parseAppManifest(fx('appmanifest_730.acf'), 'D:\\SteamLibrary');
  assert.equal(g.name, 'Counter-Strike 2');
  assert.equal(g.launchUri, 'steam://rungameid/730');
  assert.match(g.cover, /730\/library_600x900\.jpg/);
  assert.match(g.installLocation, /Counter-Strike Global Offensive/);
});
test('manifest Epic: URI de launch e exe', () => {
  const g = parseEpicManifest(fx('epic.item'));
  assert.equal(g.name, 'Fortnite');
  assert.match(g.launchUri, /^com\.epicgames\.launcher:\/\/apps\/fn%3Aabc123%3AFortnite/);
  assert.match(g.executable, /FortniteClient-Win64-Shipping\.exe/);
});
test('PresentMon CSV de TESTE: resumo coerente', () => {
  const { frames } = parsePresentMonCsv(fx('presentmon-teste.csv'));
  assert.equal(frames.length, 600);
  const s = summarizeFrames(frames);
  assert.ok(s.avgFps >= 55 && s.avgFps <= 62, `avgFps=${s.avgFps}`);
  assert.ok(s.onePercentLowFps < s.avgFps);
  assert.ok(performanceTips(s).length >= 1);
});
test('sem dados: resumo null e dica honesta', () => {
  assert.equal(summarizeFrames([]), null);
  assert.match(performanceTips(null)[0], /indisponível/);
});
