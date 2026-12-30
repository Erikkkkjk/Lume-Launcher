const test = require('node:test');
const assert = require('node:assert');
const {
  F9_VK, parseF9WatcherLine, createF9LineBuffer, createF9ToggleGate,
  canOpenOverlay, decideF9Toggle, buildF9WatcherScript,
  encodePowerShellCommand, buildF9WatcherCommand,
} = require('../src/lib/f9watcher');

// Fixtures no formato exato que o script PowerShell imprime no stdout.
const STDOUT_FIXTURE = 'LUME_F9_READY\r\nLUME_F9_DOWN\r\nLUME_F9_UP\r\n';

test('parser: linhas do observador e ruído ignorado', () => {
  assert.deepEqual(parseF9WatcherLine('LUME_F9_READY'), { type: 'ready' });
  assert.deepEqual(parseF9WatcherLine('LUME_F9_DOWN\r'), { type: 'down' });
  assert.deepEqual(parseF9WatcherLine('  LUME_F9_UP  '), { type: 'up' });
  assert.equal(parseF9WatcherLine(''), null);
  assert.equal(parseF9WatcherLine('Windows PowerShell'), null);
  assert.equal(parseF9WatcherLine('LUME_F9_DOWN extra'), null);
  assert.equal(parseF9WatcherLine(null), null);
  assert.equal(parseF9WatcherLine(undefined), null);
});

test('buffer: fixture completa, chunks partidos e várias linhas juntas', () => {
  const whole = createF9LineBuffer();
  assert.deepEqual(whole.push(STDOUT_FIXTURE).map(e => e.type), ['ready', 'down', 'up']);
  assert.equal(whole.pending, '');

  // Chunk pode partir no meio do token e do CRLF.
  const split = createF9LineBuffer();
  assert.deepEqual(split.push('LUME_F9_REA'), []);
  assert.deepEqual(split.push('DY\r'), []);
  assert.deepEqual(split.push('\nLUME_F9_DO').map(e => e.type), ['ready']);
  assert.deepEqual(split.push('WN\nruído qualquer\nLUME_F9_UP\n').map(e => e.type), ['down', 'up']);
  assert.equal(split.pending, '');

  // LF puro também funciona; resto sem quebra fica pendente.
  const lf = createF9LineBuffer();
  assert.deepEqual(lf.push('LUME_F9_DOWN\nLUME_F9_').map(e => e.type), ['down']);
  assert.equal(lf.pending, 'LUME_F9_');
});

test('gate: mesmo aperto pelas duas fontes alterna uma vez só', () => {
  const gate = createF9ToggleGate({ windowMs: 500 });
  assert.equal(gate.tryAccept('watcher', 1000), true);
  // globalShortcut vendo o MESMO aperto físico logo depois: dedupe.
  assert.equal(gate.tryAccept('globalShortcut', 1030), false);
  assert.equal(gate.tryAccept('globalShortcut', 1400), false);
  // Silêncio de 500ms desde o último evento: próximo aperto vale,
  // venha de qualquer fonte.
  assert.equal(gate.tryAccept('globalShortcut', 1900), true);
  assert.equal(gate.lastAcceptedAt, 1900);
  assert.equal(gate.lastSource, 'globalShortcut');
  // E o observador duplicando esse aperto também é barrado.
  assert.equal(gate.tryAccept('watcher', 1950), false);
});

test('gate: F9 segurado (repetição) não fica alternando', () => {
  const gate = createF9ToggleGate({ windowMs: 500 });
  assert.equal(gate.tryAccept('globalShortcut', 0), true);
  // Repetição automática da tecla segurada, a cada 100ms por 2s.
  for (let t = 100; t <= 2000; t += 100) {
    assert.equal(gate.tryAccept('globalShortcut', t), false, `t=${t}`);
  }
  // Soltou, esperou a janela de silêncio: aperta de novo e vale.
  assert.equal(gate.tryAccept('watcher', 2500), true);
});

test('gate: reset libera o primeiro aperto da próxima sessão', () => {
  const gate = createF9ToggleGate({ windowMs: 500 });
  assert.equal(gate.tryAccept('watcher', 1000), true);
  gate.reset();
  assert.equal(gate.tryAccept('watcher', 1100), true);
  assert.equal(gate.lastAcceptedAt, 1100);
});

test('canOpenOverlay: só com sessão ativa (não encerrando)', () => {
  assert.equal(canOpenOverlay(null), false);
  assert.equal(canOpenOverlay(undefined), false);
  assert.equal(canOpenOverlay(false), false);
  assert.equal(canOpenOverlay({}), false);
  assert.equal(canOpenOverlay({ gameId: 'steam:730', finishing: true }), false);
  assert.equal(canOpenOverlay({ gameId: 'steam:730', finishing: false }), true);
  assert.equal(canOpenOverlay({ gameId: 'scan:c:\\jogos\\x.exe' }), true);
});

test('decideF9Toggle: sem sessão não alterna nem consome o gate', () => {
  const gate = createF9ToggleGate({ windowMs: 500 });
  // Launcher aberto sem jogo: F9 não faz nada, de nenhuma fonte.
  assert.deepEqual(decideF9Toggle({ session: null, source: 'watcher', now: 1000, gate }),
    { toggle: false, reason: 'no-session' });
  assert.deepEqual(decideF9Toggle({ session: null, source: 'globalShortcut', now: 1010, gate }),
    { toggle: false, reason: 'no-session' });
  // Jogo abriu logo depois: o primeiro aperto de verdade não foi
  // bloqueado pelos apertos sem sessão.
  const session = { gameId: 'steam:730', finishing: false };
  assert.deepEqual(decideF9Toggle({ session, source: 'watcher', now: 1100, gate }),
    { toggle: true, reason: 'ok' });
  // Duplicata do mesmo aperto pela outra fonte: dedupe.
  assert.deepEqual(decideF9Toggle({ session, source: 'globalShortcut', now: 1130, gate }),
    { toggle: false, reason: 'debounced' });
  // Sessão encerrando volta a travar.
  assert.deepEqual(decideF9Toggle({
    session: { gameId: 'steam:730', finishing: true }, source: 'watcher', now: 5000, gate,
  }), { toggle: false, reason: 'no-session' });
});

test('script do observador: GetAsyncKeyState no F9, sem hook nem injeção', () => {
  const script = buildF9WatcherScript({ parentPid: 4242 });
  assert.equal(F9_VK, 0x78);
  assert.match(script, /GetAsyncKeyState\(120\)/); // VK_F9 = 0x78 = 120
  assert.match(script, /-band 32768/); // bit alto: tecla apertada
  assert.match(script, /DllImport\("user32\.dll"\)/);
  assert.doesNotMatch(script, /SetWindowsHookEx|WH_KEYBOARD|GetKeyboardState/);
  assert.match(script, /\$parentPid = 4242/);
  assert.match(script, /Get-Process -Id \$parentPid/); // sai se o launcher morrer
  assert.match(script, /LUME_F9_READY/);
  assert.match(script, /LUME_F9_DOWN/);
  assert.match(script, /LUME_F9_UP/);
  assert.match(script, /\$debounceMs = 300/);
  assert.match(script, /Start-Sleep -Milliseconds \$pollMs/);
  // Estado inicial lido antes do loop: F9 já segurado não vira aperto.
  assert.ok(script.indexOf('$prevDown = Test-F9Down') < script.indexOf('while ($true)'));
  // Borda de descida: só emite DOWN quando estava solto.
  assert.match(script, /if \(\$down -and -not \$prevDown\)/);
});

test('script: parâmetros são saneados (nada de injeção via opção)', () => {
  const script = buildF9WatcherScript({
    parentPid: '1; Remove-Item C:\\', pollMs: 1, debounceMs: 999999, vk: 9999,
  });
  assert.match(script, /\$parentPid = 0\r\n/); // não-numérico vira 0 (sem checagem)
  assert.match(script, /\$pollMs = 10\r\n/);
  assert.match(script, /\$debounceMs = 5000\r\n/);
  assert.match(script, /GetAsyncKeyState\(254\)/);
  assert.doesNotMatch(script, /Remove-Item/);
});

test('comando: powershell sem perfil, script em -EncodedCommand íntegro', () => {
  const { file, args, script } = buildF9WatcherCommand({ parentPid: 777 });
  assert.equal(file, 'powershell.exe');
  assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-EncodedCommand']);
  const decoded = Buffer.from(args[3], 'base64').toString('utf16le');
  assert.equal(decoded, script);
  assert.equal(encodePowerShellCommand(script), args[3]);
  assert.match(decoded, /\$parentPid = 777/);
});
