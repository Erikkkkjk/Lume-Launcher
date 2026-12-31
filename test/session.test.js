const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const {
  parseTasklistCsv, detectGameProcess, snapshotPids,
  createSessionController, describeSessionState, classifyHelperProcess,
  isOwnProcess, deriveKnownNames, buildProcessListScript,
  buildProcessListCommand, parseProcessListOutput,
} = require('../src/lib/session');
// Testes de FPS ficam aqui porque a v0.4.5 não tem test/fps.test.js
// próprio nesta frente; a lógica é de src/lib/fps.js.
const {
  classifyPresentMonError, classifyNoFramesYet, createFpsCaptureController,
  buildPresentMonArgs, parsePresentMonCsv, rollingFps,
} = require('../src/lib/fps');
const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

const procs = [
  { ProcessId: 10, Name: 'steam.exe', ExecutablePath: 'C:\\Steam\\steam.exe' },
  { ProcessId: 20, Name: 'cs2.exe', ExecutablePath: 'D:\\SteamLibrary\\steamapps\\common\\CS2\\game\\bin\\cs2.exe' },
  { ProcessId: 21, Name: 'CrashReporter.exe', ExecutablePath: 'D:\\SteamLibrary\\steamapps\\common\\CS2\\CrashReporter.exe' },
];
test('detecção: filho lançado pela loja, dentro da pasta', () => {
  const dir = 'D:\\SteamLibrary\\steamapps\\common\\CS2';
  assert.equal(detectGameProcess(procs, { installLocation: dir }).pid, 20);
  assert.equal(detectGameProcess(procs,
    { executable: `${dir}\\game\\bin\\cs2.exe` }).pid, 20);
  // Só o ajudante na pasta: sem principal (não mede FPS de crash reporter).
  const onlyHelper = detectGameProcess([procs[2]], { installLocation: dir });
  assert.equal(onlyHelper.process, null);
  assert.equal(onlyHelper.alive, true);
});
test('parseTasklistCsv: reserva sem caminho', () => {
  const list = parseTasklistCsv('"cs2.exe","1234","Console","1","100.000 K"\r\n"steam.exe","999","Console","1","50.000 K"');
  assert.deepEqual(list.map(p => p.ProcessId), [1234, 999]);
});
const CS2_DIR = 'D:\\SteamLibrary\\steamapps\\common\\CS2';
const gameProcs = [procs[1]];
const otherProcs = [procs[0]]; // listagem válida, jogo ausente
const mkController = (opts = {}) => createSessionController(
  { startedAt: 0, installLocation: CS2_DIR, gameName: 'Counter-Strike 2', ...opts });
const stateAt = (t, now, processes, known) =>
  t.update({ now, processes, known }).state;

test('sessão: fecha em poucos segundos, com anti-flicker', () => {
  const t = mkController();
  assert.equal(stateAt(t, 2000, otherProcs), 'waiting');
  const confirmed = t.update({ now: 4000, processes: gameProcs });
  assert.equal(confirmed.state, 'running');
  assert.equal(confirmed.justConfirmed, true);
  assert.equal(stateAt(t, 60000, gameProcs), 'running');
  assert.equal(stateAt(t, 62000, otherProcs), 'running'); // 1 ausência: flicker
  assert.equal(stateAt(t, 64000, gameProcs), 'running');
  assert.equal(stateAt(t, 66000, otherProcs), 'running');
  assert.equal(stateAt(t, 68000, otherProcs), 'running'); // 2ª: ainda paciente
  assert.equal(stateAt(t, 70000, otherProcs), 'ended'); // 3ª: encerra
});
test('sessão: nunca apareceu vira notfound sem inventar tempo', () => {
  const t = mkController({ notFoundMs: 10000 });
  assert.equal(stateAt(t, 5000, otherProcs), 'waiting');
  assert.equal(stateAt(t, 11000, otherProcs), 'notfound');
});
test('detecção ignora o próprio launcher, overlay e PresentMon', () => {
  const withOwn = [
    { ProcessId: 1, Name: 'Lume Launcher.exe',
      ExecutablePath: 'C:\\Users\\Erik\\AppData\\Local\\Programs\\Lume Launcher\\Lume Launcher.exe' },
    { ProcessId: 2, Name: 'PresentMon.exe', ExecutablePath: 'C:\\Lume\\PresentMon.exe' },
    { ProcessId: 3, Name: 'electron.exe',
      ExecutablePath: 'C:\\Users\\Erik\\AppData\\Local\\lume-launcher\\electron.exe' },
    ...procs,
  ];
  assert.equal(isOwnProcess(withOwn[0]), true);
  assert.equal(isOwnProcess(withOwn[1]), true);
  assert.equal(detectGameProcess(withOwn,
    { executable: withOwn[0].ExecutablePath }).process, null);
  assert.equal(detectGameProcess(withOwn, { installLocation: CS2_DIR }).pid, 20);
});
test('ajudante na pasta indica jogo vivo, sem virar principal', () => {
  const onlyHelper = detectGameProcess([procs[2]], { installLocation: CS2_DIR });
  assert.equal(onlyHelper.alive, true);
  assert.equal(onlyHelper.process, null);
  assert.equal(detectGameProcess([procs[0]], { installLocation: CS2_DIR }).alive, false);
  assert.equal(detectGameProcess(procs, { installLocation: '' }).alive, false);
});
test('sessão: known=false não conta como ausência', () => {
  const t = mkController({ notFoundMs: 10000 });
  assert.equal(stateAt(t, 20000, otherProcs, false), 'waiting'); // sem notfound
  assert.equal(stateAt(t, 21000, gameProcs), 'running');
  // Listagem falhando várias vezes: sessão não morre.
  assert.equal(stateAt(t, 30000, otherProcs, false), 'running');
  assert.equal(stateAt(t, 40000, otherProcs, false), 'running');
  assert.equal(stateAt(t, 50000, otherProcs, false), 'running');
  // Ausências de verdade contam do zero depois disso.
  assert.equal(stateAt(t, 52000, otherProcs), 'running');
  assert.equal(stateAt(t, 54000, otherProcs), 'running');
  assert.equal(stateAt(t, 56000, otherProcs), 'ended');
});
test('sessão: ausência contínua de 6s encerra mesmo com poucos polls', () => {
  const t = mkController();
  assert.equal(stateAt(t, 1000, gameProcs), 'running');
  assert.equal(stateAt(t, 10000, otherProcs), 'running');
  assert.equal(stateAt(t, 16500, otherProcs), 'ended'); // 6,5s sem aparecer
});

// ---------- v0.4.5: detecção combinada (caso ZZZ) ----------
const zzz = fixture('processos-zzz.json');
const zzzOpts = { ...zzz.game, baseline: snapshotPids(zzz.baseline), launchedAt: 1000 };

test('ZZZ: só launcher/anticheat na pasta confirma sessão, sem virar principal', () => {
  const d = detectGameProcess(zzz.launcherAberto, { ...zzzOpts, foregroundPid: 400 });
  assert.equal(d.process, null); // FPS não mede launcher/anticheat
  assert.equal(d.alive, true); // mas a sessão já conta horas
  assert.ok(d.helpers.length >= 2);
  assert.match(d.aliveReason, /ajudante\/anticheat/);
});

test('ZZZ: exe real fora da pasta é achado (novo + filho do launcher + caminho menciona o jogo)', () => {
  const d = detectGameProcess(zzz.jogoAberto, { ...zzzOpts, foregroundPid: 420 });
  assert.equal(d.pid, 420);
  assert.equal(d.name, 'ZenlessZoneZero.exe');
  assert.ok(d.signals.includes('new-after-launch'));
  assert.ok(d.signals.includes('parent-related'));
  assert.ok(d.signals.includes('path-mentions-game'));
  assert.ok(d.signals.includes('foreground'));
  assert.equal(d.confidence, 'high');
});

test('ZZZ sem baseline e sem foreground: caminho que menciona o jogo + nome derivado bastam', () => {
  const d = detectGameProcess(zzz.jogoAberto, { ...zzz.game });
  assert.equal(d.pid, 420);
});

test('detecção: processo novo sozinho e foreground sozinho NÃO confirmam', () => {
  const list = [
    ...zzz.baseline,
    { ProcessId: 500, Name: 'chrome.exe', ExecutablePath: 'C:\\Program Files\\Google\\Chrome\\chrome.exe', ParentProcessId: 300 },
    { ProcessId: 510, Name: 'notepad.exe', ExecutablePath: 'C:\\Windows\\notepad.exe', ParentProcessId: 300 },
  ];
  const d = detectGameProcess(list, { ...zzzOpts, foregroundPid: 200 }); // Discord focado (já existia)
  assert.equal(d.process, null);
  assert.equal(d.alive, false);
  // Novo + focado, fora da pasta, nome desconhecido: confirma (jogo focado).
  const focused = detectGameProcess(list, { ...zzzOpts, foregroundPid: 500 });
  assert.equal(focused.pid, 500);
});

test('detecção: dentro da pasta de instalação, ignorando ajudantes como principal', () => {
  const dir = 'D:\\SteamLibrary\\steamapps\\common\\CS2';
  const list = [
    { ProcessId: 20, Name: 'cs2.exe', ExecutablePath: `${dir}\\game\\bin\\cs2.exe` },
    { ProcessId: 21, Name: 'CrashReporter.exe', ExecutablePath: `${dir}\\CrashReporter.exe` },
    { ProcessId: 22, Name: 'EasyAntiCheat.exe', ExecutablePath: `${dir}\\EasyAntiCheat\\EasyAntiCheat.exe` },
  ];
  const d = detectGameProcess(list, { installLocation: dir });
  assert.equal(d.pid, 20);
  assert.equal(d.helpers.length, 2);
  assert.ok(classifyHelperProcess(list[1])); // CrashReporter = ajudante
  assert.equal(classifyHelperProcess(list[0]), null);
  // Só ajudantes: sem principal; sem baseline, mantém/confirmava como vivo.
  const onlyHelpers = detectGameProcess(list.slice(1), { installLocation: dir });
  assert.equal(onlyHelpers.process, null);
  assert.equal(onlyHelpers.alive, true);
  // Ajudante que JÁ estava na baseline não confirma lançamento novo,
  // mas conta como aliveWeak (mantém sessão já confirmada).
  const preExisting = detectGameProcess(list.slice(1),
    { installLocation: dir, baseline: snapshotPids(list.slice(1)) });
  assert.equal(preExisting.alive, false);
  assert.equal(preExisting.aliveWeak, true);
});

test('detecção: nome conhecido novo confirma mesmo sem caminho (tasklist)', () => {
  const list = parseTasklistCsv('"steam.exe","100","Console","1","1 K"\r\n"ZenlessZoneZero.exe","420","Console","1","1 K"');
  const d = detectGameProcess(list, { ...zzz.game, baseline: new Set([100]) });
  assert.equal(d.pid, 420);
  assert.ok(deriveKnownNames(zzz.game).includes('zenlesszonezero.exe'));
});

test('listagem de processos: script traz pai/foreground e parser aceita novo/antigo/lixo', () => {
  const script = buildProcessListScript();
  assert.match(script, /ParentProcessId/);
  assert.match(script, /GetForegroundWindow/);
  assert.match(script, /foregroundPid/);
  const { args } = buildProcessListCommand();
  assert.equal(Buffer.from(args[args.length - 1], 'base64').toString('utf16le'), script);
  const parsed = parseProcessListOutput(JSON.stringify({ foregroundPid: 420, processes: zzz.jogoAberto }));
  assert.equal(parsed.known, true);
  assert.equal(parsed.foregroundPid, 420);
  assert.equal(parsed.processes.length, zzz.jogoAberto.length);
  assert.equal(parseProcessListOutput(JSON.stringify(zzz.baseline)).known, true);
  assert.deepEqual(parseProcessListOutput(''), { processes: [], foregroundPid: null, known: false });
  assert.equal(parseProcessListOutput('lixo').known, false);
  assert.equal(parseProcessListOutput('{"foregroundPid":0,"processes":[]}').known, false);
});

// ---------- v0.4.5: controlador de sessão ----------
test('controlador ZZZ: confirma no launcher, conta do clique, troca p/ jogo e recaptura FPS', () => {
  const events = [];
  const saves = [];
  const c = createSessionController({
    startedAt: 0, ...zzz.game, baseline: snapshotPids(zzz.baseline),
    onEvent: e => events.push(e.type), onSave: r => saves.push(r.durationSeconds),
  });
  let r = c.update({ now: 2000, processes: zzz.baseline, foregroundPid: 200 });
  assert.equal(r.state, 'waiting');
  assert.equal(r.confirmed, false);
  assert.equal(r.durationSeconds, null); // não inventa tempo
  assert.match(describeSessionState(r), /Aguardando o processo/);

  r = c.update({ now: 10000, processes: zzz.launcherAberto, foregroundPid: 400 });
  assert.equal(r.state, 'running');
  assert.equal(r.justConfirmed, true);
  assert.equal(r.confirmedAt, 10000);
  assert.equal(r.countingSince, 0); // horas desde o clique
  assert.equal(r.durationSeconds, 10);
  assert.equal(r.pid, null); // ainda sem principal p/ FPS
  assert.equal(r.shouldSave, true);
  assert.match(describeSessionState(r), /ajudante\/anticheat ativo/);

  r = c.update({ now: 76000, processes: zzz.jogoAberto, foregroundPid: 420 });
  assert.equal(r.pid, 420);
  assert.equal(r.pidChanged, true);
  assert.equal(r.previousPid, null);
  assert.equal(r.recaptureFps, true);
  assert.equal(r.durationSeconds, 76); // o 01:16 do print, contando
  assert.equal(r.shouldSave, true);

  // Gravação incremental a cada 15s, sem evento novo de confirmação.
  r = c.update({ now: 80000, processes: zzz.jogoAberto, foregroundPid: 420 });
  assert.equal(r.shouldSave, false);
  r = c.update({ now: 92000, processes: zzz.jogoAberto, foregroundPid: 420 });
  assert.equal(r.shouldSave, true);
  assert.ok(events.includes('confirmed'));
  assert.ok(events.includes('pid-changed'));
  assert.ok(saves.length >= 3);
});

test('controlador: troca launcher->jogo com PID explícito e principal que some/volta', () => {
  const dir = 'C:\\Jogos\\Exemplo';
  const stub = { ProcessId: 10, Name: 'ExemploLauncher.exe', ExecutablePath: `${dir}\\ExemploLauncher.exe` };
  const game = { ProcessId: 11, Name: 'Exemplo.exe', ExecutablePath: `${dir}\\Exemplo.exe`, ParentProcessId: 10 };
  const helper = { ProcessId: 12, Name: 'EasyAntiCheat.exe', ExecutablePath: `${dir}\\EasyAntiCheat.exe`, ParentProcessId: 11 };
  const c = createSessionController({
    startedAt: 0, installLocation: dir, gameName: 'Exemplo', knownPid: 10,
    baseline: new Set([1]),
  });
  let r = c.update({ now: 1000, processes: [stub] });
  assert.equal(r.confirmed, true);
  assert.equal(r.pid, 10);
  r = c.update({ now: 5000, processes: [stub, game, helper], foregroundPid: 11 });
  assert.equal(r.pid, 11);
  assert.equal(r.previousPid, 10);
  assert.equal(r.recaptureFps, true);
  // Principal some, anticheat mantém a sessão viva.
  r = c.update({ now: 60000, processes: [helper] });
  assert.equal(r.state, 'running');
  assert.equal(r.alive, true);
  assert.equal(r.mainMissing, true);
  assert.equal(r.pid, 11);
  // Principal volta com outro PID: recaptura de novo.
  const game2 = { ...game, ProcessId: 13 };
  r = c.update({ now: 65000, processes: [helper, game2], foregroundPid: 13 });
  assert.equal(r.pid, 13);
  assert.equal(r.pidChanged, true);
  assert.equal(r.recaptureFps, true);
});

test('controlador: listagem vazia/falha (known=false) nunca encerra nem vira notfound', () => {
  const c = createSessionController({
    startedAt: 0, ...zzz.game, baseline: snapshotPids(zzz.baseline), notFoundMs: 10000,
  });
  // Aguardando: falha de listagem além do notFoundMs não mata.
  let r = c.update({ now: 60000, processes: null, known: false });
  assert.equal(r.state, 'waiting');
  r = c.update({ now: 70000, processes: [] }); // vazia = não sabemos
  assert.equal(r.state, 'waiting');
  r = c.update({ now: 80000, processes: zzz.jogoAberto, foregroundPid: 420 });
  assert.equal(r.state, 'running');
  // Rodando: listagem falhando por muito tempo não encerra.
  for (const now of [90000, 120000, 300000]) {
    r = c.update({ now, processes: null, known: false });
    assert.equal(r.state, 'running', `now=${now}`);
  }
  assert.equal(r.durationSeconds, 300);
  // Ausência de verdade (listagem boa, jogo sumiu): encerra no limite,
  // com endedAt no último instante visto vivo.
  r = c.update({ now: 302000, processes: zzz.jogoFechado });
  assert.equal(r.state, 'running'); // 1ª ausência: anti-flicker
  r = c.update({ now: 304000, processes: zzz.jogoFechado });
  assert.equal(r.state, 'running');
  r = c.update({ now: 306000, processes: zzz.jogoFechado });
  assert.equal(r.state, 'ended');
  assert.equal(r.justEnded, true);
  assert.equal(r.endedAt, 80000);
  assert.equal(r.durationSeconds, 80);
  assert.equal(r.shouldSave, true);
});

test('controlador: nunca apareceu vira notfound sem duração inventada', () => {
  const c = createSessionController({
    startedAt: 0, ...zzz.game, baseline: snapshotPids(zzz.baseline), notFoundMs: 10000,
  });
  let r = c.update({ now: 5000, processes: zzz.baseline });
  assert.equal(r.state, 'waiting');
  r = c.update({ now: 11000, processes: zzz.baseline });
  assert.equal(r.state, 'notfound');
  assert.equal(r.durationSeconds, null);
  assert.match(describeSessionState(r), /Não achei o processo/);
});

// ---------- v0.4.5: FPS / PresentMon ----------
test('PresentMon: classificação de erros da fixture simulada', () => {
  const { casos } = fixture('presentmon-erros.json');
  for (const caso of casos) {
    const r = classifyPresentMonError(caso);
    assert.equal(r.code, caso.esperado, caso.id);
    assert.ok(r.reason.length > 20, caso.id);
    assert.doesNotMatch(r.reason, /sem medição ainda/i, caso.id);
  }
  const admin = classifyPresentMonError(casos[0]);
  assert.equal(admin.fatal, true);
  assert.equal(admin.retryable, false);
  assert.match(admin.hint, /administrador/);
  const busy = classifyPresentMonError(casos[2]);
  assert.equal(busy.retryable, true);
  const missing = classifyPresentMonError({ presentMonFound: false });
  assert.equal(missing.code, 'presentmon-missing');
  assert.equal(missing.fatal, true);
  const enoent = classifyPresentMonError({ spawnError: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }) });
  assert.equal(enoent.code, 'presentmon-missing');
  assert.equal(classifyPresentMonError({ pid: 0 }).code, 'waiting-process');
});

test('PresentMon: sem quadros ainda tem motivo, nunca FPS inventado', () => {
  assert.equal(classifyNoFramesYet({ elapsedMs: 1000 }).code, 'starting');
  const noFrames = classifyNoFramesYet({ elapsedMs: 60000, frameCount: 0, processAlive: true });
  assert.equal(noFrames.code, 'no-frames');
  assert.match(noFrames.reason, /não apresentou quadros/);
  assert.equal(classifyNoFramesYet({ elapsedMs: 60000, frameCount: 5 }), null);
  assert.equal(rollingFps([]), null);
  assert.deepEqual(buildPresentMonArgs(420),
    ['--process_id', '420', '--output_stdout', '--terminate_on_proc_exit', '--no_console_stats']);
  assert.equal(buildPresentMonArgs(0), null);
  assert.equal(buildPresentMonArgs('abc'), null);
});

test('PresentMon: parser ignora aviso antes do cabeçalho e filtra outro PID', () => {
  const csv = [
    'PresentMon starting...',
    'Application,ProcessID,MsBetweenPresents,Dropped',
    'ZenlessZoneZero.exe,420,16.7,0',
    'Outro.exe,999,8.3,0',
    'ZenlessZoneZero.exe,420,16.7,1',
  ].join('\n');
  const { frames } = parsePresentMonCsv(csv, { processId: 420 });
  assert.equal(frames.length, 1);
  assert.equal(frames[0].pid, 420);
  assert.equal(frames[0].application, 'ZenlessZoneZero.exe');
});

test('captura FPS: recaptura na troca de PID, soma quadros e desiste no erro fatal', () => {
  const fps = createFpsCaptureController({ maxRestarts: 2, restartDelayMs: 1000 });
  assert.equal(fps.status(0).code, 'waiting-process');
  assert.equal(fps.status(0).fps, null);
  let decision = fps.noteProcess(400, 0); // launcher (exemplo)
  assert.equal(decision.action, 'start');
  decision = fps.noteProcess(420, 5000); // jogo de verdade
  assert.equal(decision.action, 'restart');
  assert.equal(decision.previousPid, 400);
  assert.deepEqual(decision.args, buildPresentMonArgs(420));
  assert.equal(fps.noteProcess(420, 6000).action, 'none');
  fps.addFrames(Array.from({ length: 40 }, () => ({ ms: 16.7 })));
  assert.equal(fps.status(7000).code, 'measuring');
  assert.equal(fps.status(7000).fps, 60);
  assert.ok(fps.summary());
  assert.equal(fps.finalError(), null);

  const fps2 = createFpsCaptureController({ maxRestarts: 2, restartDelayMs: 1000 });
  fps2.noteProcess(420, 0);
  // ETW ocupado com jogo vivo: reinicia com limite.
  decision = fps2.noteExit({ code: 1, stderr: 'ETW session already exists', processAlive: true, now: 1000 });
  assert.equal(decision.action, 'restart');
  assert.equal(decision.error.code, 'etw-busy');
  decision = fps2.noteExit({ code: 1, stderr: 'ETW session already exists', processAlive: true, now: 2000 });
  assert.equal(decision.action, 'restart');
  decision = fps2.noteExit({ code: 1, stderr: 'ETW session already exists', processAlive: true, now: 3000 });
  assert.equal(decision.action, 'give-up');
  assert.equal(decision.reason, 'restart-limit');
  assert.match(fps2.finalError(), /já está em uso/);

  const fps3 = createFpsCaptureController();
  fps3.noteProcess(420, 0);
  decision = fps3.noteExit({ code: 1, stderr: 'requires administrator privileges', processAlive: true });
  assert.equal(decision.action, 'give-up'); // admin: reiniciar não resolve
  assert.equal(fps3.status(1000).code, 'no-admin');
  assert.equal(fps3.status(1000).fps, null);
  assert.match(fps3.finalError(), /administrador/);
});

test('controlador: anticheat persistente sozinho não segura a sessão para sempre', () => {
  const dir = 'C:\\Jogos\\Exemplo';
  const game = { ProcessId: 11, Name: 'Exemplo.exe', ExecutablePath: `${dir}\\Exemplo.exe` };
  const helper = { ProcessId: 12, Name: 'EasyAntiCheat.exe', ExecutablePath: `${dir}\\EasyAntiCheat.exe` };
  const c = createSessionController({
    startedAt: 0, installLocation: dir, gameName: 'Exemplo',
    baseline: new Set([1]), helperOnlyMs: 60000,
  });
  let r = c.update({ now: 1000, processes: [game, helper], foregroundPid: 11 });
  assert.equal(r.pid, 11);
  r = c.update({ now: 30000, processes: [helper] }); // jogo fechou, anticheat ficou
  assert.equal(r.state, 'running');
  assert.equal(r.mainMissing, true);
  r = c.update({ now: 70000, processes: [helper] }); // >60s só ajudante
  assert.equal(r.state, 'ended');
  assert.equal(r.endedAt, 1000); // último instante do principal
  assert.equal(r.durationSeconds, 1);
});

test('controlador: alt-tab não perde o principal já acompanhado', () => {
  const c = createSessionController({
    startedAt: 0, gameName: 'Jogo Desconhecido', baseline: new Set([100]),
  });
  const game = { ProcessId: 500, Name: 'misterio.exe', ExecutablePath: 'E:\\Games\\misterio.exe', ParentProcessId: 100 };
  let r = c.update({ now: 1000, processes: [game], foregroundPid: 500 });
  assert.equal(r.pid, 500); // novo + primeiro plano
  // Perdeu o foco: placar cai, mas o PID acompanhado continua vivo.
  r = c.update({ now: 300000, processes: [game], foregroundPid: 100 });
  assert.equal(r.state, 'running');
  assert.equal(r.pid, 500);
  assert.equal(r.mainMissing, false);
});

test('detecção: pasta de instalação genérica demais não casa qualquer processo', () => {
  const list = [{ ProcessId: 9, Name: 'qualquer.exe', ExecutablePath: 'D:\\SteamLibrary\\steamapps\\common\\OutroJogo\\qualquer.exe' }];
  const d = detectGameProcess(list, { installLocation: 'D:\\SteamLibrary\\steamapps\\common' });
  assert.equal(d.process, null);
  assert.equal(d.alive, false);
});
