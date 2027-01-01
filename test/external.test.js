const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { matchExternalGame, nextExternalState } = require('../src/lib/external');
const fx = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
const { games, processes } = fx('external-processes.json');

test('matchExternalGame: exe exato casa; helper/anticheat/launcher/loja não', () => {
  const matches = matchExternalGame(processes, games, []);
  // Hades pelo exe exato. Moon Sweepers só tem anticheat+launcher na
  // pasta (não conta). CS2 só tem appid, sem caminho conhecido (não chuta).
  assert.deepEqual(matches, [{ gameId: 'steam:1145360', pid: 200,
    exePath: 'D:\\SteamLibrary\\steamapps\\common\\Hades\\x64\\Hades.exe' }]);
});
test('matchExternalGame: sessão ativa do launcher não duplica', () => {
  assert.deepEqual(matchExternalGame(processes, games, new Set(['steam:1145360'])), []);
  assert.deepEqual(matchExternalGame(processes, games, ['steam:1145360']), []);
});
test('matchExternalGame: exe dentro da pasta e nome sem caminho', () => {
  const dentro = matchExternalGame(
    [{ pid: 7, name: 'MoonSweepers-Win64-Shipping.exe',
       path: 'C:\\Jogos\\MoonSweepers\\Binaries\\Win64\\MoonSweepers-Win64-Shipping.exe' }],
    games, []);
  assert.equal(dentro[0].gameId, 'manual:moon');
  // Processo protegido sem caminho: nome específico do exe conhecido casa.
  const semCaminho = matchExternalGame(
    [{ pid: 8, name: 'MoonSweepers.exe', path: '' }], games, []);
  assert.equal(semCaminho[0].pid, 8);
  // Nome genérico sem caminho não casa com nada.
  const generico = [{ id: 'manual:x', exePath: 'C:\\Jogos\\X\\game.exe', installDir: 'C:\\Jogos\\X' }];
  assert.deepEqual(matchExternalGame([{ pid: 9, name: 'game.exe', path: '' }], generico, []), []);
  // Pasta genérica (C:\\Jogos) não vira dono de qualquer exe dentro dela.
  const pastaGenerica = [{ id: 'manual:y', installDir: 'C:\\Jogos' }];
  assert.deepEqual(matchExternalGame(processes, pastaGenerica, []), []);
  assert.deepEqual(matchExternalGame([], games, []), []);
  assert.deepEqual(matchExternalGame(processes, [], []), []);
});
test('nextExternalState: começa, continua, debounce de 2 leituras p/ encerrar', () => {
  const m = [{ gameId: 'steam:1145360', pid: 200, exePath: 'D:\\Hades.exe' }];
  let r = nextExternalState(null, m, 1000);
  assert.equal(r.started.length, 1);
  assert.equal(r.started[0].startedAt, 1000);
  assert.equal(r.active.length, 1);
  // Continua (pid pode trocar launcher -> jogo sem reiniciar a sessão).
  r = nextExternalState(r.state, [{ ...m[0], pid: 201 }], 2000);
  assert.equal(r.started.length, 0);
  assert.equal(r.active[0].pid, 201);
  assert.equal(r.active[0].startedAt, 1000);
  // 1 leitura sem processo: ainda ativa (debounce), nada encerrado.
  r = nextExternalState(r.state, [], 3000);
  assert.equal(r.ended.length, 0);
  assert.equal(r.active.length, 1);
  // Voltou: zera o debounce.
  r = nextExternalState(r.state, m, 4000);
  assert.equal(r.active[0].misses, 0);
  // 2 leituras seguidas sem processo: encerra com endedAt = última vista.
  r = nextExternalState(r.state, [], 5000);
  r = nextExternalState(r.state, [], 6000);
  assert.equal(r.active.length, 0);
  assert.equal(r.ended.length, 1);
  assert.equal(r.ended[0].endedAt, 4000);
  assert.equal(r.ended[0].startedAt, 1000);
  // Reabrir depois começa sessão nova.
  r = nextExternalState(r.state, m, 7000);
  assert.equal(r.started[0].startedAt, 7000);
});
