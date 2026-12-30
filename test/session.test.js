const test = require('node:test');
const assert = require('node:assert');
const { matchProcess, anyProcessUnder, parseTasklistCsv, createTracker } = require('../src/lib/session');

const procs = [
  { ProcessId: 10, Name: 'steam.exe', ExecutablePath: 'C:\\Steam\\steam.exe' },
  { ProcessId: 20, Name: 'cs2.exe', ExecutablePath: 'D:\\SteamLibrary\\steamapps\\common\\CS2\\game\\bin\\cs2.exe' },
  { ProcessId: 21, Name: 'CrashReporter.exe', ExecutablePath: 'D:\\SteamLibrary\\steamapps\\common\\CS2\\CrashReporter.exe' },
];
test('matchProcess: filho lançado pela loja, dentro da pasta', () => {
  const m = matchProcess(procs, { installLocation: 'D:\\SteamLibrary\\steamapps\\common\\CS2' });
  assert.equal(m.ProcessId, 20);
  assert.equal(matchProcess(procs, { pid: 21 }).Name, 'CrashReporter.exe');
  assert.equal(matchProcess(procs, { executable: 'D:\\SteamLibrary\\steamapps\\common\\CS2\\game\\bin\\cs2.exe' }).ProcessId, 20);
  assert.equal(matchProcess([procs[2]], { installLocation: 'D:\\SteamLibrary\\steamapps\\common\\CS2' }), null);
  assert.equal(matchProcess(procs, { processName: 'cs2.exe' }).ProcessId, 20);
});
test('parseTasklistCsv: reserva sem caminho', () => {
  const list = parseTasklistCsv('"cs2.exe","1234","Console","1","100.000 K"\r\n"steam.exe","999","Console","1","50.000 K"');
  assert.deepEqual(list.map(p => p.ProcessId), [1234, 999]);
});
test('tracker: fecha em poucos segundos, com anti-flicker', () => {
  const t = createTracker({ startedAt: 0 });
  assert.equal(t.update(2000, false), 'waiting');
  assert.equal(t.update(4000, true), 'running');
  assert.equal(t.foundAt, 4000);
  assert.equal(t.update(60000, true), 'running');
  assert.equal(t.update(62000, false), 'running'); // 1 ausência: flicker
  assert.equal(t.update(64000, true), 'running');
  assert.equal(t.update(66000, false), 'running');
  assert.equal(t.update(68000, false), 'running'); // 2ª ausência: ainda paciente
  assert.equal(t.update(70000, false), 'ended'); // 3ª ausência: encerra
});
test('tracker: nunca apareceu vira notfound sem inventar tempo', () => {
  const t = createTracker({ startedAt: 0, notFoundMs: 10000 });
  assert.equal(t.update(5000, false), 'waiting');
  assert.equal(t.update(11000, false), 'notfound');
});
test('matchProcess ignora o próprio launcher, overlay e PresentMon', () => {
  const withOwn = [
    { ProcessId: 1, Name: 'Lume Launcher.exe',
      ExecutablePath: 'C:\\Users\\Erik\\AppData\\Local\\Programs\\Lume Launcher\\Lume Launcher.exe' },
    { ProcessId: 2, Name: 'PresentMon.exe', ExecutablePath: 'C:\\Lume\\PresentMon.exe' },
    { ProcessId: 3, Name: 'electron.exe',
      ExecutablePath: 'C:\\Users\\Erik\\AppData\\Local\\lume-launcher\\electron.exe' },
    ...procs,
  ];
  assert.equal(matchProcess(withOwn, { pid: 1 }), null);
  assert.equal(matchProcess(withOwn, { processName: 'PresentMon.exe' }), null);
  assert.equal(matchProcess(withOwn,
    { executable: 'C:\\Users\\Erik\\AppData\\Local\\Programs\\Lume Launcher\\Lume Launcher.exe' }), null);
  assert.equal(matchProcess(withOwn,
    { installLocation: 'D:\\SteamLibrary\\steamapps\\common\\CS2' }).ProcessId, 20);
});
test('anyProcessUnder: ajudante na pasta indica jogo vivo', () => {
  const dir = 'D:\\SteamLibrary\\steamapps\\common\\CS2';
  assert.equal(anyProcessUnder(procs, dir), true);
  assert.equal(anyProcessUnder([procs[2]], dir), true); // só CrashReporter
  assert.equal(anyProcessUnder([procs[0]], dir), false);
  assert.equal(anyProcessUnder(procs, ''), false);
  assert.equal(anyProcessUnder([], dir), false);
});
test('tracker: known=false não conta como ausência', () => {
  const t = createTracker({ startedAt: 0, notFoundMs: 10000 });
  assert.equal(t.update(20000, false, false), 'waiting'); // sem notfound
  assert.equal(t.update(21000, true), 'running');
  // Listagem falhando várias vezes: sessão não morre.
  assert.equal(t.update(30000, false, false), 'running');
  assert.equal(t.update(40000, false, false), 'running');
  assert.equal(t.update(50000, false, false), 'running');
  // Ausências de verdade contam do zero depois disso.
  assert.equal(t.update(52000, false), 'running');
  assert.equal(t.update(54000, false), 'running');
  assert.equal(t.update(56000, false), 'ended');
});
test('tracker: ausência contínua de 6s encerra mesmo com poucos polls', () => {
  const t = createTracker({ startedAt: 0 });
  assert.equal(t.update(1000, true), 'running');
  assert.equal(t.update(10000, false), 'running');
  assert.equal(t.update(16500, false), 'ended'); // 6,5s sem aparecer
});
