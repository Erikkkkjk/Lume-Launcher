const test = require('node:test');
const assert = require('node:assert');
const {
  F9_VK, parseF9WatcherLine, createF9LineBuffer, createF9ToggleGate,
  canOpenOverlay, decideF9Toggle, buildF9WatcherScript,
  encodePowerShellCommand, buildF9WatcherCommand,
  shouldRunF9Watcher, classifyF9WatcherFailure, createF9WatcherSupervisor,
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
  assert.deepEqual(args.slice(0, -1),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand']);
  const decoded = Buffer.from(args[args.length - 1], 'base64').toString('utf16le');
  assert.equal(decoded, script);
  assert.equal(encodePowerShellCommand(script), args[args.length - 1]);
  assert.match(decoded, /\$parentPid = 777/);
});

// ---------- v0.4.5: sessão aguardando processo, gate rápido, supervisão ----------
test('canOpenOverlay: sessão aguardando processo TAMBÉM abre overlay e roda observador', () => {
  // O print do ZZZ: sessão ativa, processo ainda não achado, sem PID.
  const waiting = { gameId: 'steam:4162040', finishing: false, pid: null, state: 'waiting' };
  assert.equal(canOpenOverlay(waiting), true);
  assert.equal(shouldRunF9Watcher(waiting), true);
  assert.equal(canOpenOverlay({ gameId: 'steam:1', state: 'running', pid: 420 }), true);
  assert.equal(canOpenOverlay({ gameId: 'steam:1', state: 'ended' }), false);
  assert.equal(canOpenOverlay({ gameId: 'steam:1', state: 'notfound' }), false);
  assert.equal(shouldRunF9Watcher(null), false);
  assert.equal(shouldRunF9Watcher({ gameId: 'steam:1', finishing: true, state: 'waiting' }), false);

  const gate = createF9ToggleGate({ windowMs: 500 });
  assert.deepEqual(decideF9Toggle({ session: waiting, source: 'watcher', now: 1000, gate }),
    { toggle: true, reason: 'ok' });
});

test('gate: abrir e fechar rápido (com UP no meio) funciona; duplicata não', () => {
  const gate = createF9ToggleGate({ windowMs: 500 });
  assert.equal(gate.tryAccept('watcher', 1000), true); // abriu
  gate.noteUp(1100); // soltou
  assert.equal(gate.tryAccept('watcher', 1250), true); // fechou rápido
  gate.noteUp(1350);
  // Duplicata atrasada da outra fonte logo após o fechamento: dedupe.
  assert.equal(gate.tryAccept('globalShortcut', 1400), false);
  // Aperto novo depois do dedupe, mesmo sem silêncio de 500ms: vale.
  assert.equal(gate.tryAccept('watcher', 1600), true);
});

test('decideF9Toggle: UP registra subida sem alternar nem consumir aperto', () => {
  const gate = createF9ToggleGate({ windowMs: 500 });
  const session = { gameId: 'steam:1', state: 'waiting' };
  assert.deepEqual(decideF9Toggle({ session, source: 'watcher', now: 1000, gate }),
    { toggle: true, reason: 'ok' });
  assert.deepEqual(decideF9Toggle({ session, source: 'watcher', now: 1100, gate, eventType: 'up' }),
    { toggle: false, reason: 'key-up' });
  assert.deepEqual(decideF9Toggle({ session, source: 'watcher', now: 1250, gate }),
    { toggle: true, reason: 'ok' });
  // Duplicata do mesmo aperto pela outra fonte continua barrada.
  assert.deepEqual(decideF9Toggle({ session, source: 'globalShortcut', now: 1280, gate }),
    { toggle: false, reason: 'debounced' });
});

test('parser/buffer: heartbeat e linha de erro do observador', () => {
  assert.deepEqual(parseF9WatcherLine('LUME_F9_ALIVE'), { type: 'alive' });
  assert.deepEqual(parseF9WatcherLine('LUME_F9_ERROR Add-Type falhou: acesso negado'),
    { type: 'error', message: 'Add-Type falhou: acesso negado' });
  const buffer = createF9LineBuffer();
  const events = buffer.push('LUME_F9_READY\r\nLUME_F9_ALIVE\r\nLUME_F9_DOWN\r\n');
  assert.deepEqual(events.map(e => e.type), ['ready', 'alive', 'down']);
});

test('script v0.4.5: stdout sem buffering, heartbeat e erro sem morrer em silêncio', () => {
  const script = buildF9WatcherScript({ parentPid: 4242 });
  assert.match(script, /StreamWriter\(\[Console\]::OpenStandardOutput\(\)\)/);
  assert.match(script, /\$writer\.AutoFlush = \$true/);
  assert.match(script, /\[Console\]::SetOut\(\$writer\)/);
  assert.match(script, /LUME_F9_ALIVE/);
  assert.match(script, /LUME_F9_ERROR Add-Type falhou/);
  // Erro no loop emite e continua (não é mais ErrorActionPreference Stop).
  assert.match(script, /\$ErrorActionPreference = 'Continue'/);
  assert.doesNotMatch(script, /ErrorActionPreference = 'Stop'/);
});

test('supervisão: classifica morte do observador e decide reinício', () => {
  const missing = classifyF9WatcherFailure({
    spawnError: Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' }),
    sessionActive: true,
  });
  assert.equal(missing.kind, 'powershell-missing');
  assert.equal(missing.shouldRestart, false);
  assert.match(missing.watcherError, /powershell\.exe não encontrado/);

  const addType = classifyF9WatcherFailure({
    code: 1, stderr: 'LUME_F9_ERROR Add-Type falhou: compilação barrada', sessionActive: true,
  });
  assert.equal(addType.kind, 'addtype-failed');
  assert.equal(addType.shouldRestart, false);
  assert.match(addType.watcherError, /Add-Type/);

  const early = classifyF9WatcherFailure({ code: 1, ready: false, runtimeMs: 500, attempts: 0, sessionActive: true });
  assert.equal(early.kind, 'exited-early');
  assert.equal(early.shouldRestart, true);
  assert.equal(early.delayMs, 1000);
  assert.match(early.watcherError, /Reiniciando o observador \(1\/3\)/);

  const noSession = classifyF9WatcherFailure({ code: 1, ready: true, runtimeMs: 60000, sessionActive: false });
  assert.equal(noSession.shouldRestart, false);

  const exhausted = classifyF9WatcherFailure({ code: 1, ready: true, runtimeMs: 60000, attempts: 3, sessionActive: true });
  assert.equal(exhausted.shouldRestart, false);
});

test('supervisor: ready/alive limpam erro, silêncio vira diagnóstico, exit reinicia com backoff', () => {
  const sup = createF9WatcherSupervisor({ maxAttempts: 3, silenceMs: 15000 });
  sup.noteStart(0);
  assert.equal(sup.checkSilence(10000).silent, false);
  const silent = sup.checkSilence(20000);
  assert.equal(silent.silent, true);
  assert.match(silent.watcherError, /não ficou pronto/);

  sup.noteEvent({ type: 'ready' }, 21000);
  assert.equal(sup.ready, true);
  assert.equal(sup.watcherError, '');
  sup.noteEvent({ type: 'alive' }, 26000);
  assert.equal(sup.checkSilence(30000).silent, false);
  assert.match(sup.checkSilence(50000).watcherError, /sem sinal de vida/);

  const decision = sup.noteExit({ code: 1, sessionActive: true }, 51000);
  assert.equal(decision.shouldRestart, true);
  assert.equal(sup.attempts, 1);
  assert.match(sup.watcherError, /Reiniciando/);
  sup.reset();
  assert.equal(sup.attempts, 0);
  assert.equal(sup.watcherError, '');
});

test('supervisor: observador que viveu bastante não é loop de crash', () => {
  const sup = createF9WatcherSupervisor({ maxAttempts: 1 });
  sup.noteStart(0);
  sup.noteEvent({ type: 'ready' }, 1000);
  const first = sup.noteExit({ code: 1, sessionActive: true }, 120000);
  assert.equal(first.shouldRestart, true);
  sup.noteStart(121000);
  sup.noteEvent({ type: 'ready' }, 122000);
  const second = sup.noteExit({ code: 1, sessionActive: true }, 300000);
  assert.equal(second.shouldRestart, true); // conta zerou pelo tempo vivo
});
