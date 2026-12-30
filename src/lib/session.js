// Detecção de processo e máquina de estados da sessão (puro, testável).
//
// v0.4.5 — o caso real que motivou a reescrita: Zenless Zone Zero (Steam,
// launcher próprio + anticheat) aberto e focado, mas o launcher dizia
// "Aguardando o processo do jogo aparecer..." por mais de um minuto:
// horas não contavam, FPS não pegava. Causas prováveis, todas tratadas
// aqui: (1) o exe real pode ficar FORA da pasta que o manifesto indica
// (subpasta irmã, outra unidade); (2) dentro da pasta só aparecem
// ajudantes (launcher/anticheat) e a regra antiga desistia ali, sem
// olhar o resto da lista; (3) ExecutablePath pode vir vazio p/ processo
// protegido/elevado, sobrando só nome+PID.
//
// A detecção agora é combinada e pontuada (detectGameProcess): nenhum
// sinal fraco sozinho confirma o jogo, mas sinais fracos juntos
// confirmam. Sinais: exe exato do manifesto, caminho dentro da pasta de
// instalação, nome conhecido/derivado, processo NOVO após o clique em
// Jogar (baseline de PIDs capturada antes do lançamento), processo da
// janela em primeiro plano, filho de launcher/loja/processo da pasta e
// caminho que menciona o nome do jogo. Ajudantes conhecidos (anticheat,
// crashpad, launcher do jogo, overlay de terceiros) nunca viram o
// processo principal (FPS não mede ajudante), mas um ajudante novo/dentro
// da pasta CONFIRMA que o jogo subiu e mantém a sessão viva enquanto o
// exe principal troca de PID (launcher -> jogo).
//
// Quem spawna/lista processo é o main.js; aqui só entra lista simulada
// ou real no formato do CIM: [{ProcessId, Name, ExecutablePath,
// ParentProcessId?, CreationDate?}] (tasklist sem caminho também serve).
const path = require('path');

// ---------- normalização ----------
const normPath = p => String(p || '').replace(/\//g, '\\').toLowerCase();
const compact = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const dirPrefix = dir => (dir ? normPath(dir).replace(/\\+$/, '') + '\\' : '');

function parseStartedAtMs(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = String(value);
  const dotNet = text.match(/\/Date\((-?\d+)(?:[+-]\d+)?\)\//); // ConvertTo-Json do PS 5.1
  if (dotNet) return Number(dotNet[1]);
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}
// Aceita CIM (ProcessId/Name/ExecutablePath), tasklist e variantes
// camelCase, p/ o main não precisar traduzir nada antes de chamar.
function normalizeProcess(p) {
  if (!p || typeof p !== 'object') return null;
  const pid = Number(p.ProcessId ?? p.processId ?? p.pid ?? p.PID);
  const name = String(p.Name ?? p.name ?? '').trim();
  if (!Number.isFinite(pid) && !name) return null;
  return {
    pid: Number.isFinite(pid) ? pid : null,
    name,
    executablePath: String(p.ExecutablePath ?? p.executablePath ?? p.path ?? ''),
    parentPid: Number(p.ParentProcessId ?? p.parentProcessId ?? p.parentPid) || null,
    startedAtMs: parseStartedAtMs(p.CreationDate ?? p.creationDate ?? p.startedAtMs ?? p.startedAt),
    raw: p,
  };
}
const normalizeList = procs => (procs || []).map(normalizeProcess).filter(Boolean);

// O próprio launcher/overlay e o PresentMon NUNCA são o jogo (sessão não
// pode contar tempo/FPS do Lume nem do medidor).
function isOwnProcess(p) {
  const n = normalizeProcess(p) || { name: '', executablePath: '' };
  const name = n.name.toLowerCase();
  const exePath = normPath(n.executablePath);
  const hay = `${name} ${exePath}`;
  return /lume[ -]launcher/.test(hay)
    || /lume[ -]overlay/.test(hay)
    || /\bpresentmon(\.exe)?\b/.test(hay)
    || (name === 'electron.exe' && /lume/.test(exePath));
}

// ---------- ajudantes e ruído ----------
// Ajudante: acompanha o jogo (anticheat/crash/launcher/overlay), mantém a
// sessão viva, mas não é o processo principal nem alvo do PresentMon.
const HELPER_PATTERNS = [
  ['anticheat', /(easyanticheat|battleye|anticheat|anti-cheat|vanguard|vgc\.exe|vgk\.exe|beservice|ace[-_ ]|anticheatexpert|sguard|tenprotect|mhyprot|hoyokprotect|kprotect)/i],
  ['crash', /(crashpad|crashreport|crashhandler|crashreporter|werfault)/i],
  ['overlay', /(gameoverlayui|overlay|rtss|rivatuner|fpsmonitor)/i],
  ['updater', /(updater|update[-_ ]?helper|setup|unins|redist|vcredist|dxsetup|dotnet|ngen)/i],
  ['launcher', /(launcher|bootstrapper|riotclient|epicgameslauncher|steamwebhelper)/i],
  ['helper', /(helper|service[-_ ]?host|watchdog)/i],
];
function classifyHelperProcess(p) {
  const n = normalizeProcess(p) || { name: '', executablePath: '' };
  const hay = `${n.name} ${n.executablePath}`;
  for (const [kind, re] of HELPER_PATTERNS) if (re.test(hay)) return kind;
  return null;
}
const isHelperProcess = p => classifyHelperProcess(p) !== null;

// Ruído: processo do Windows/loja/app comum que surge depois do clique
// sem ser o jogo. Nunca confirma sessão sozinho (mas steam.exe e o
// launcher da Epic como PAI de um processo novo são sinal forte).
const NOISE_NAMES = new Set([
  'steam.exe', 'epicgameslauncher.exe', 'steamwebhelper.exe', 'gameoverlayui.exe',
  'powershell.exe', 'pwsh.exe', 'cmd.exe', 'conhost.exe', 'dllhost.exe',
  'runtimebroker.exe', 'searchhost.exe', 'searchindexer.exe', 'textinputhost.exe',
  'applicationframehost.exe', 'shellexperiencehost.exe', 'startmenuexperiencehost.exe',
  'widgets.exe', 'widgetservice.exe', 'msedgewebview2.exe', 'explorer.exe',
  'dwm.exe', 'csrss.exe', 'winlogon.exe', 'fontdrvhost.exe', 'sihost.exe',
  'taskhostw.exe', 'ctfmon.exe', 'discord.exe', 'obs64.exe', 'obs32.exe',
  'gamebar.exe', 'gamebarftserver.exe', 'xboxgamebar.exe', 'nvidia overlay.exe',
  'nvcontainer.exe', 'presentmon.exe', 'werfault.exe', 'wermgr.exe',
  'browser_broker.exe', 'smartscreen.exe', 'securityhealthservice.exe',
]);
const STORE_LAUNCHER_NAMES = new Set(['steam.exe', 'epicgameslauncher.exe', 'steamwebhelper.exe']);
const isNoiseProcess = p => {
  const n = normalizeProcess(p);
  return Boolean(n && NOISE_NAMES.has(n.name.toLowerCase()));
};

// ---------- nomes conhecidos derivados ----------
function deriveKnownNames({ executable, processName, knownNames, gameName, installLocation } = {}) {
  const out = new Set();
  const add = name => {
    const base = path.win32.basename(String(name || '').trim()).toLowerCase();
    if (base) out.add(base.endsWith('.exe') ? base : `${base}.exe`);
  };
  add(processName);
  add(executable);
  for (const name of knownNames || []) add(name);
  // Nome do jogo/pasta compactado: "Zenless Zone Zero" -> zenlesszonezero.exe.
  // É só um sinal entre outros (nunca confirma sozinho fora da pasta).
  for (const label of [gameName, installLocation ? path.win32.basename(normPath(installLocation).replace(/\\+$/, '')) : '']) {
    const token = compact(label);
    if (token.length >= 5) out.add(`${token}.exe`);
  }
  return [...out];
}
function gameNameTokens({ gameName, installLocation, executable } = {}) {
  const tokens = new Set();
  const stem = executable ? path.win32.basename(String(executable)).replace(/\.exe$/i, '') : '';
  const folder = installLocation ? path.win32.basename(normPath(installLocation).replace(/\\+$/, '')) : '';
  for (const label of [gameName, folder, stem]) {
    const token = compact(label);
    if (token.length >= 6) tokens.add(token);
  }
  return [...tokens];
}

// Baseline: PIDs que já existiam ANTES do clique em Jogar. Processo fora
// da baseline = surgiu depois do lançamento (sinal, não prova sozinho).
function snapshotPids(procs) {
  const out = new Set();
  for (const p of normalizeList(procs)) if (p.pid != null) out.add(p.pid);
  return out;
}
function toPidSet(baseline) {
  if (baseline == null) return null;
  if (baseline instanceof Set) return baseline;
  if (Array.isArray(baseline)) {
    if (baseline.length && typeof baseline[0] === 'object') return snapshotPids(baseline);
    return new Set(baseline.map(Number).filter(Number.isFinite));
  }
  if (typeof baseline === 'object' && Array.isArray(baseline.pids)) return toPidSet(baseline.pids);
  return null;
}

const SIGNAL_LABELS = {
  'exact-executable': 'executável exato do manifesto',
  'inside-install': 'dentro da pasta de instalação',
  'known-name': 'nome de executável conhecido',
  'new-after-launch': 'processo novo após o clique em Jogar',
  'started-after-launch': 'iniciado depois do lançamento',
  'foreground': 'janela em primeiro plano',
  'parent-related': 'filho do launcher/loja ou de processo da pasta do jogo',
  'path-mentions-game': 'caminho menciona o nome do jogo',
  'current-pid': 'processo já acompanhado pela sessão',
  'explicit-pid': 'processo lançado diretamente pelo launcher',
  'name-only-listing': 'nome conhecido (listagem sem caminho)',
  'helper-alive': 'ajudante/anticheat do jogo rodando',
};
const describeSignals = signals => (signals || []).map(s => SIGNAL_LABELS[s] || s).join(' + ');

// Detecção combinada. opts:
//   pid/currentPid   PID já acompanhado (gruda nele se continuar válido)
//   explicitPid      PID lançado direto pelo Lume (stub pode ser ajudante)
//   executable, processName, knownNames[], gameName
//   installLocation, installLocations[]
//   baseline/baselinePids  Set/array de PIDs de antes do clique (ou null)
//   foregroundPid / foregroundProcess / foreground ({pid,...} ou número)
//   launchedAt/startedAt, now
// Retorna { process (objeto original ou null), pid, name, executablePath,
//   score, confidence, signals, reason, alive, aliveWeak, aliveReason,
//   helpers[], candidates[], currentAlive, hasBaseline, foregroundPid }
// alive = sinal forte o bastante p/ CONFIRMAR a sessão; aliveWeak = só
// mantém viva uma sessão já confirmada (ex.: ajudante que já estava lá).
function detectGameProcess(procs, opts = {}) {
  const list = normalizeList(procs).filter(p => !isOwnProcess(p.raw));
  const byPid = new Map(list.filter(p => p.pid != null).map(p => [p.pid, p]));
  const baseline = toPidSet(opts.baseline ?? opts.baselinePids);
  const currentPid = Number(opts.currentPid ?? opts.pid) || null;
  const explicitPid = Number(opts.explicitPid) || null;
  const fg = opts.foregroundProcess ?? opts.foreground ?? opts.foregroundPid;
  const foregroundPid = Number(
    fg && typeof fg === 'object' ? (fg.pid ?? fg.ProcessId ?? fg.processId) : fg) || null;
  const launchedAtRaw = Number(opts.launchedAt ?? opts.startedAt);
  const launchedAt = Number.isFinite(launchedAtRaw) ? launchedAtRaw : null;
  const installDirs = [opts.installLocation, ...(opts.installLocations || [])].filter(Boolean);
  // Pasta genérica demais (raiz do disco, steamapps\common, Program
  // Files) casaria qualquer processo: não serve como sinal "dentro".
  const usableDir = dir => {
    const norm = normPath(dir).replace(/\\+$/, '');
    const parts = norm.split('\\').filter(Boolean);
    if (parts.length < 2) return false;
    if (/\\steamapps\\common$/.test(norm)) return false;
    if (/^[a-z]:\\(program files( \(x86\))?|windows|users)$/.test(norm)) return false;
    return true;
  };
  const prefixes = installDirs.filter(usableDir).map(dirPrefix).filter(Boolean);
  const exactExe = normPath(opts.executable);
  const knownNames = new Set(deriveKnownNames(opts));
  // Nome afirmado pelo chamador (manifesto/processName) vale mais que
  // nome derivado do título/pasta: sozinho já identifica o processo.
  const explicitNames = new Set(deriveKnownNames({
    executable: opts.executable, processName: opts.processName, knownNames: opts.knownNames,
  }));
  const tokens = gameNameTokens(opts);

  // Sinais básicos por processo.
  for (const p of list) {
    const exePath = normPath(p.executablePath);
    p.helperKind = classifyHelperProcess(p.raw);
    p.isHelper = p.helperKind !== null;
    p.isNoise = NOISE_NAMES.has(p.name.toLowerCase());
    p.signals = [];
    p.inside = Boolean(exePath && prefixes.some(pre => exePath.startsWith(pre)));
    p.exact = Boolean(exePath && exactExe && exePath === exactExe);
    p.knownName = knownNames.has(p.name.toLowerCase());
    p.explicitName = explicitNames.has(p.name.toLowerCase());
    p.isNew = baseline ? (p.pid != null && !baseline.has(p.pid)) : false;
    p.startedAfter = Boolean(launchedAt != null && p.startedAtMs != null
      && p.startedAtMs >= launchedAt - 2000);
    p.foreground = Boolean(foregroundPid && p.pid === foregroundPid);
    p.pathMentions = Boolean(exePath && !p.inside
      && tokens.some(t => compact(exePath).includes(t)));
    if (p.exact) p.signals.push('exact-executable');
    if (p.inside) p.signals.push('inside-install');
    if (p.knownName) p.signals.push('known-name');
    if (p.isNew) p.signals.push('new-after-launch');
    if (p.startedAfter && !p.isNew) p.signals.push('started-after-launch');
    if (p.foreground) p.signals.push('foreground');
    if (p.pathMentions) p.signals.push('path-mentions-game');
    if (currentPid && p.pid === currentPid) p.signals.push('current-pid');
    if (explicitPid && p.pid === explicitPid) p.signals.push('explicit-pid');
  }
  // Pai relacionado: sobe a árvore (até 6 níveis) procurando loja,
  // processo dentro da pasta, ajudante da pasta ou o PID acompanhado.
  // É o sinal que pega o exe real fora da pasta lançado pelo launcher.
  for (const p of list) {
    let parent = p.parentPid ? byPid.get(p.parentPid) : null;
    let hops = 0;
    while (parent && hops < 6) {
      const parentName = parent.name.toLowerCase();
      if (STORE_LAUNCHER_NAMES.has(parentName) || parent.inside || parent.exact
        || (currentPid && parent.pid === currentPid)
        || (explicitPid && parent.pid === explicitPid)
        || (parent.isHelper && (parent.inside || parent.pathMentions || parent.isNew))) {
        p.parentRelated = true;
        break;
      }
      parent = parent.parentPid ? byPid.get(parent.parentPid) : null;
      hops += 1;
    }
    if (p.parentRelated) p.signals.push('parent-related');
  }

  const scoreOf = p => {
    let score = 0;
    if (p.exact) score += 100;
    if (p.inside) score += 60;
    if (p.knownName) score += 45;
    if (p.explicitName) score += 25;
    if (p.foreground) score += 40;
    if (p.pathMentions) score += 35;
    if (p.parentRelated) score += 30;
    if (p.isNew) score += 25;
    if (p.startedAfter && !p.isNew) score += 15;
    if (currentPid && p.pid === currentPid && !p.isHelper) score += 20; // gruda no atual
    // PID explícito (stub lançado direto) só garante o limiar: um jogo
    // de verdade com sinais melhores tem que conseguir tomar o lugar.
    if (explicitPid && p.pid === explicitPid) score = Math.max(score, 55);
    // Listagem sem caminho (tasklist): nome conhecido é o que resta.
    if (p.knownName && !p.executablePath) { score += 20; p.signals.push('name-only-listing'); }
    return score;
  };
  for (const p of list) p.score = scoreOf(p);

  // Principal: não-ruído e (não-ajudante, ou o PID explícito lançado
  // direto). Limiar 55 = combinações como novo+primeiro plano (65),
  // novo+caminho menciona o jogo (60), novo+filho do launcher (55),
  // dentro da pasta (60), nome conhecido novo (70). Sinal fraco sozinho
  // (só novo, só primeiro plano, só nome fora da pasta) NÃO confirma.
  const MAIN_THRESHOLD = 55;
  const mainCandidates = list
    .filter(p => !p.isNoise && (!p.isHelper || (explicitPid && p.pid === explicitPid)))
    .filter(p => p.score >= MAIN_THRESHOLD)
    .sort((a, b) => b.score - a.score);
  const main = mainCandidates[0] || null;

  // Ajudantes vivos: confirmam (alive) se surgiram com o lançamento ou
  // estão focados/dentro da pasta sendo novos; se já estavam lá antes do
  // clique, só mantêm viva sessão já confirmada (aliveWeak).
  const helpers = list.filter(p => p.isHelper && !p.isNoise
    && (p.inside || p.exact || p.pathMentions || p.knownName
      || (p.isNew && (p.parentRelated || p.foreground))));
  const helperStrong = helpers.some(p => p.isNew || p.startedAfter || p.foreground
    || p.parentRelated || (explicitPid && p.pid === explicitPid)
    || (!baseline && p.inside));
  const helperWeak = helpers.length > 0;
  const explicitAlive = Boolean(explicitPid && byPid.has(explicitPid));
  const currentAlive = Boolean(currentPid && byPid.has(currentPid));

  const alive = Boolean(main) || helperStrong || explicitAlive;
  const aliveWeak = alive || helperWeak || currentAlive
    || list.some(p => p.inside || (p.knownName && !p.isNoise));
  let aliveReason = '';
  if (main) aliveReason = describeSignals(main.signals);
  else if (helperStrong) aliveReason = 'ajudante/anticheat do jogo surgiu após o lançamento';
  else if (explicitAlive) aliveReason = 'processo lançado pelo launcher ainda rodando';
  else if (aliveWeak) aliveReason = 'processo da pasta do jogo ainda rodando';

  const candidateView = p => ({
    pid: p.pid, name: p.name, executablePath: p.executablePath,
    score: p.score, signals: [...p.signals], isHelper: p.isHelper, helperKind: p.helperKind,
  });
  return {
    process: main ? main.raw : null,
    pid: main ? main.pid : null,
    name: main ? main.name : '',
    executablePath: main ? main.executablePath : '',
    score: main ? main.score : 0,
    confidence: !main ? 'none' : main.score >= 90 ? 'high' : main.score >= 65 ? 'medium' : 'low',
    signals: main ? [...main.signals] : [],
    reason: main ? describeSignals(main.signals) : aliveReason,
    alive,
    aliveWeak,
    aliveReason,
    helpers: helpers.map(candidateView),
    candidates: [...list]
      .filter(p => p.score > 0 && !p.isNoise)
      .sort((a, b) => b.score - a.score).slice(0, 5).map(candidateView),
    currentAlive,
    current: currentPid && byPid.has(currentPid) ? candidateView(byPid.get(currentPid)) : null,
    hasBaseline: Boolean(baseline),
    foregroundPid,
  };
}

// Compatível com a API antiga: devolve o processo principal ou null.
// Diferença p/ a v0.4.4: só ajudantes dentro da pasta NÃO bloqueiam mais
// os outros sinais (era o bug do ZZZ: launcher na pasta, jogo fora dela).
function matchProcess(procs, opts = {}) {
  const explicitPid = opts.explicitPid ?? opts.pid;
  const detection = detectGameProcess(procs, { ...opts, explicitPid });
  if (detection.process) return detection.process;
  // PID explícito vivo mas ajudante/ruído: quem chamou apontou p/ ele.
  if (explicitPid) {
    const found = normalizeList(procs)
      .find(p => p.pid === Number(explicitPid) && !isOwnProcess(p.raw));
    if (found) return found.raw;
  }
  return null;
}
// Algum processo (mesmo ajudante/anticheat) rodando dentro da pasta?
function processesUnder(procs, installLocation) {
  const prefix = dirPrefix(installLocation);
  if (!prefix) return [];
  return normalizeList(procs)
    .filter(p => !isOwnProcess(p.raw) && p.executablePath
      && normPath(p.executablePath).startsWith(prefix))
    .map(p => p.raw);
}
const anyProcessUnder = (procs, installLocation) => processesUnder(procs, installLocation).length > 0;

// Reserva sem caminho: `tasklist /fo csv /nh`.
function parseTasklistCsv(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^"((?:[^"]|"")+?)","(\d+)"/);
    if (m) out.push({ Name: m[1].replace(/""/g, '"'), ProcessId: Number(m[2]), ExecutablePath: '' });
  }
  return out;
}

// ---------- listagem de processos p/ o main (script + parser) ----------
// Um PowerShell só devolve processos (com pai e hora de início) e o PID
// da janela em primeiro plano — sem hook, só leitura de estado.
// GetForegroundWindow pode falhar (sessão sem desktop): foregroundPid=0
// e a detecção segue sem esse sinal.
function buildProcessListScript({ includeForeground = true } = {}) {
  const lines = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    '$fgPid = 0',
  ];
  if (includeForeground) {
    lines.push(
      'try {',
      "  Add-Type -TypeDefinition @'",
      'using System;',
      'using System.Runtime.InteropServices;',
      'public static class LumeForeground {',
      '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
      '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
      '}',
      "'@",
      '  $hwnd = [LumeForeground]::GetForegroundWindow()',
      '  if ($hwnd -ne [IntPtr]::Zero) {',
      '    [uint32]$fg = 0',
      '    [void][LumeForeground]::GetWindowThreadProcessId($hwnd, [ref]$fg)',
      '    $fgPid = [int]$fg',
      '  }',
      '} catch { $fgPid = 0 }',
    );
  }
  lines.push(
    '$procs = @(Get-CimInstance Win32_Process | Select-Object ProcessId,Name,ExecutablePath,ParentProcessId,CreationDate)',
    '[pscustomobject]@{ foregroundPid = $fgPid; processes = $procs } | ConvertTo-Json -Compress -Depth 4',
    '',
  );
  return lines.join('\r\n');
}
function buildProcessListCommand(options = {}) {
  const script = buildProcessListScript(options);
  return {
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    script,
  };
}
// Aceita o JSON novo {foregroundPid, processes}, o array antigo do CIM e
// lixo/vazio. known=false = "não sabemos" (listagem falhou): a sessão
// NÃO pode encerrar nem virar notfound por isso.
function parseProcessListOutput(text) {
  const raw = String(text || '').trim();
  if (!raw) return { processes: [], foregroundPid: null, known: false };
  let value;
  try { value = JSON.parse(raw); } catch { return { processes: [], foregroundPid: null, known: false }; }
  if (Array.isArray(value)) {
    return { processes: value, foregroundPid: null, known: value.length > 0 };
  }
  if (value && typeof value === 'object') {
    const processes = Array.isArray(value.processes) ? value.processes
      : value.processes ? [value.processes] : [];
    const foregroundPid = Number(value.foregroundPid) || null;
    return { processes, foregroundPid, known: processes.length > 0 };
  }
  return { processes: [], foregroundPid: null, known: false };
}
function parseForegroundPid(text) {
  const n = Number(String(text || '').trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ---------- tracker antigo (compatível) ----------
// Estados: waiting, running, ended, notfound. known=false (listagem
// falhou/vazia) não conta como ausência.
function createTracker({ startedAt, notFoundMs = 180000, missMs = 6000 } = {}) {
  let foundAt = null, missSince = null, misses = 0, done = false, state = 'waiting';
  return {
    get foundAt() { return foundAt; },
    get state() { return state; },
    update(now, found, known = true) {
      if (done) { state = state === 'notfound' ? 'notfound' : 'ended'; return state; }
      if (found) {
        if (!foundAt) foundAt = now;
        missSince = null; misses = 0;
        state = 'running';
        return state;
      }
      if (!known) { state = foundAt ? 'running' : 'waiting'; return state; }
      if (!foundAt) {
        if (now - startedAt > notFoundMs) { done = true; state = 'notfound'; return state; }
        state = 'waiting';
        return state;
      }
      if (!missSince) missSince = now;
      misses += 1;
      if (misses >= 3 || now - missSince >= missMs) { done = true; state = 'ended'; return state; }
      state = 'running';
      return state;
    },
  };
}

// ---------- controlador de sessão (v0.4.5) ----------
// Junta detecção + contagem + gravação incremental + troca de PID.
// Regras:
// - Horas contam a partir do clique (startedAt) assim que QUALQUER sinal
//   forte confirma o lançamento (principal ou ajudante novo): o tempo de
//   loading/launcher do jogo não se perde, e confirmedAt guarda quando a
//   confirmação chegou. Sem confirmação, durationSeconds=null (nunca
//   inventa tempo de sessão que não apareceu).
// - shouldSave=true na confirmação, na troca de PID, a cada
//   saveIntervalMs e no fim: o main grava o registro nesses momentos e
//   um fechamento abrupto perde no máximo saveIntervalMs.
// - PID trocou (launcher -> jogo, ou jogo reiniciou): pidChanged +
//   recaptureFps=true p/ o main reiniciar o PresentMon no PID novo.
//   Principal some mas ajudante mantém vivo: sessão segue, e quando o
//   principal volta (mesmo PID ou outro) recaptureFps=true de novo.
// - Listagem falha/vazia (known=false, processes null/vazio sem
//   known=true explícito) nunca encerra nem vira notfound.
// - Encerra após missLimit ausências seguidas ou missMs contínuos sem
//   nenhum sinal (nem ajudante); endedAt = último instante visto vivo.
// Callbacks opcionais (onEvent genérico + específicos) recebem o mesmo
// objeto que update() devolve; exceção em callback não mata a sessão
// (fica em result.callbackError).
function createSessionController(opts = {}) {
  const startedAt = Number.isFinite(Number(opts.startedAt)) && opts.startedAt != null
    ? Number(opts.startedAt) : Date.now();
  const notFoundMs = opts.notFoundMs ?? 180000;
  const missMs = opts.missMs ?? 6000;
  const missLimit = opts.missLimit ?? 3;
  const saveIntervalMs = opts.saveIntervalMs ?? 15000;
  // Principal já visto sumiu e só restou ajudante por mais que isso:
  // o jogo fechou e o anticheat/serviço ficou — encerra em vez de
  // contar horas para sempre. Antes do 1º principal não há limite
  // (launcher do jogo pode demorar atualizando).
  const helperOnlyMs = opts.helperOnlyMs ?? 180000;
  const detectOpts = {
    executable: opts.executable || '',
    installLocation: opts.installLocation || '',
    installLocations: opts.installLocations || [],
    processName: opts.processName || '',
    knownNames: opts.knownNames || [],
    gameName: opts.gameName || '',
    launchedAt: startedAt,
  };
  let baseline = toPidSet(opts.baseline ?? opts.baselinePids);
  let explicitPid = Number(opts.knownPid ?? opts.explicitPid) || null;
  let confirmedAt = null;
  let mainPid = explicitPid;
  let mainName = '';
  let mainPath = '';
  let mainMissing = false;
  let lastSeenAt = explicitPid ? startedAt : null;
  let lastMainSeenAt = explicitPid ? startedAt : null;
  let misses = 0;
  let missSince = null;
  let ended = false;
  let endReason = null;
  let endedAt = null;
  let lastSaveAt = startedAt;
  let lastDetection = null;
  let pendingConfirmEvent = false;
  if (explicitPid) {
    // Spawn direto pelo Lume: lançamento já confirmado no clique.
    confirmedAt = startedAt;
    pendingConfirmEvent = true;
  }
  const countingSince = () => (confirmedAt ? startedAt : null);
  const durationAt = (now, aliveNow, known) => {
    if (!confirmedAt) return null;
    const end = ended ? (endedAt ?? lastSeenAt ?? now)
      : (aliveNow || !known ? now : (lastSeenAt ?? now));
    return Math.max(0, Math.round((end - startedAt) / 1000));
  };
  function buildResult(now, extra = {}) {
    const state = ended ? endReason
      : confirmedAt ? 'running' : 'waiting';
    return {
      state,
      confirmed: Boolean(confirmedAt),
      justConfirmed: false,
      confirmedAt,
      countingSince: countingSince(),
      startedAt,
      durationSeconds: durationAt(now, extra.alive, extra.known !== false),
      pid: mainPid,
      processName: mainName,
      executablePath: mainPath,
      mainMissing,
      lastSeenAt,
      lastMainSeenAt,
      alive: Boolean(extra.alive),
      known: extra.known !== false,
      pidChanged: false,
      previousPid: null,
      mainReturned: false,
      recaptureFps: false,
      shouldSave: false,
      justEnded: false,
      endReason,
      endedAt,
      misses,
      detection: lastDetection,
      ...extra,
      // extra não pode apagar os campos derivados acima:
      state, confirmed: Boolean(confirmedAt), confirmedAt,
      countingSince: countingSince(), pid: mainPid,
    };
  }
  function emit(result) {
    const events = [];
    if (result.justConfirmed) events.push(['confirmed', opts.onConfirm]);
    if (result.pidChanged || result.mainReturned) events.push(['pid-changed', opts.onPidChange]);
    if (result.justEnded) events.push([result.endReason || 'ended', opts.onEnd]);
    if (result.shouldSave) events.push(['save-due', opts.onSave]);
    for (const [type, specific] of events) {
      for (const cb of [opts.onEvent, specific]) {
        if (typeof cb !== 'function') continue;
        try {
          if (cb === opts.onEvent) cb({ type, ...result });
          else cb(result);
        } catch (e) {
          result.callbackError = String((e && e.message) || e);
        }
      }
    }
    return result;
  }
  function finish(now, reason = 'ended', endedAtOverride = null) {
    if (ended) return buildResult(now, { known: true });
    ended = true;
    endReason = reason === 'notfound' ? (confirmedAt ? 'ended' : 'notfound') : reason;
    endedAt = endedAtOverride ?? (endReason === 'ended' && lastSeenAt ? lastSeenAt : now);
    const result = buildResult(now, {
      known: true, alive: false, justEnded: true, shouldSave: true,
    });
    result.durationSeconds = durationAt(now, false, true);
    lastSaveAt = now;
    return emit(result);
  }
  function update(input = {}, maybeProcs, maybeOpts) {
    // Aceita update({now, processes, known, foregroundPid}) e
    // update(now, processes, {known, foregroundPid}).
    const arg = typeof input === 'number'
      ? { ...(maybeOpts || {}), now: input, processes: maybeProcs }
      : input;
    const now = arg.now != null && Number.isFinite(Number(arg.now)) ? Number(arg.now) : Date.now();
    const processes = arg.processes ?? arg.procs ?? null;
    const known = arg.known === true ? true
      : arg.known === false || !processes || processes.length === 0 ? false : true;
    if (ended) return buildResult(now, { known });

    if (!known) {
      // Não sabemos: mantém estado, não conta ausência. Se já confirmado,
      // a gravação incremental continua (o relógio da sessão anda).
      const shouldSave = Boolean(confirmedAt && now - lastSaveAt >= saveIntervalMs);
      if (shouldSave) lastSaveAt = now;
      const result = buildResult(now, {
        known: false, alive: Boolean(confirmedAt), shouldSave,
        justConfirmed: pendingConfirmEvent,
      });
      pendingConfirmEvent = false;
      return emit(result);
    }

    const detection = detectGameProcess(processes, {
      ...detectOpts,
      baseline,
      currentPid: mainPid,
      // Stub explícito só enquanto ele for o principal acompanhado.
      explicitPid: explicitPid && mainPid === explicitPid ? explicitPid : null,
      foregroundPid: arg.foregroundPid ?? null,
      foregroundProcess: arg.foregroundProcess ?? arg.foreground ?? null,
      now,
    });
    lastDetection = detection;
    const alive = detection.alive || (Boolean(confirmedAt) && detection.aliveWeak);

    if (!alive) {
      if (!confirmedAt) {
        if (now - startedAt > notFoundMs) return finish(now, 'notfound');
        return emit(buildResult(now, { known: true, alive: false }));
      }
      if (!missSince) missSince = now;
      misses += 1;
      if (misses >= missLimit || now - missSince >= missMs) return finish(now, 'ended');
      return emit(buildResult(now, { known: true, alive: false }));
    }

    misses = 0;
    missSince = null;
    lastSeenAt = now;
    let justConfirmed = pendingConfirmEvent;
    pendingConfirmEvent = false;
    if (!confirmedAt) {
      confirmedAt = now;
      justConfirmed = true;
    }
    let pidChanged = false;
    let previousPid = null;
    let mainReturned = false;
    // PID acompanhado continua na lista (ex.: jogo perdeu o foco e o
    // placar caiu): ele ainda é o principal, não é "só ajudante".
    const currentStillMain = !detection.process && mainPid && detection.current
      && !detection.current.isHelper
      && !NOISE_NAMES.has(String(detection.current.name || '').toLowerCase());
    if (!detection.process && !currentStillMain && lastMainSeenAt
      && mainPid && now - lastMainSeenAt > helperOnlyMs) {
      return finish(now, 'ended', lastMainSeenAt);
    }
    if (currentStillMain) {
      mainMissing = false;
      lastMainSeenAt = now;
    } else if (detection.process && detection.pid) {
      if (detection.pid !== mainPid) {
        pidChanged = true;
        previousPid = mainPid;
        mainPid = detection.pid;
      } else if (mainMissing) {
        mainReturned = true;
      }
      mainName = detection.name;
      mainPath = detection.executablePath;
      mainMissing = false;
      lastMainSeenAt = now;
    } else {
      // Vivo só por ajudante: principal trocando de PID ou ainda subindo.
      mainMissing = Boolean(mainPid);
    }
    const recaptureFps = pidChanged || mainReturned;
    const shouldSave = justConfirmed || recaptureFps
      || now - lastSaveAt >= saveIntervalMs;
    if (shouldSave) lastSaveAt = now;
    const result = buildResult(now, {
      known: true, alive: true, justConfirmed, pidChanged, previousPid,
      mainReturned, recaptureFps, shouldSave,
    });
    result.durationSeconds = durationAt(now, true, true);
    return emit(result);
  }
  return {
    update,
    finish,
    snapshot(now = Date.now()) { return buildResult(now, { known: true, alive: Boolean(confirmedAt) && !ended }); },
    setBaseline(procsOrPids) {
      baseline = toPidSet(procsOrPids);
      return Boolean(baseline);
    },
    noteKnownPid(pid, now = Date.now()) {
      const n = Number(pid) || null;
      if (!n || ended) return false;
      explicitPid = n;
      if (!mainPid) mainPid = n;
      if (!confirmedAt) { confirmedAt = now; pendingConfirmEvent = true; }
      lastSeenAt = now;
      return true;
    },
    get state() { return ended ? endReason : confirmedAt ? 'running' : 'waiting'; },
    get confirmed() { return Boolean(confirmedAt); },
    get confirmedAt() { return confirmedAt; },
    get countingSince() { return countingSince(); },
    get pid() { return mainPid; },
    get lastSeenAt() { return lastSeenAt; },
    get detection() { return lastDetection; },
  };
}

// Texto de estado p/ overlay/resumo, sem "sem medição" genérico quando
// já se sabe o que está acontecendo.
function describeSessionState(result) {
  if (!result) return 'Nenhum jogo em sessão. Abra um jogo pelo launcher.';
  const detection = result.detection || {};
  if (result.state === 'notfound') {
    return 'Não achei o processo do jogo para monitorar (pode ter aberto por outra conta ou fechado antes de aparecer).';
  }
  if (result.state === 'ended' || result.state === 'replaced') return 'Sessão encerrada.';
  if (result.state === 'waiting') {
    if (detection.helpers && detection.helpers.length) {
      return 'Launcher/anticheat do jogo detectado. Aguardando o processo principal do jogo aparecer…';
    }
    if (detection.candidates && detection.candidates.length) {
      return 'Aguardando o processo do jogo aparecer… (há processos novos, ainda sem confirmar qual é o jogo)';
    }
    return 'Aguardando o processo do jogo aparecer…';
  }
  if (result.mainMissing || !result.pid) {
    return 'Jogo em sessão (ajudante/anticheat ativo). Aguardando o processo principal para medir FPS…';
  }
  return 'Jogo detectado. Medindo FPS com PresentMon…';
}

module.exports = {
  matchProcess,
  detectGameProcess,
  anyProcessUnder,
  processesUnder,
  isOwnProcess,
  isHelperProcess,
  classifyHelperProcess,
  isNoiseProcess,
  deriveKnownNames,
  snapshotPids,
  parseTasklistCsv,
  buildProcessListScript,
  buildProcessListCommand,
  parseProcessListOutput,
  parseForegroundPid,
  normalizeProcess,
  createTracker,
  createSessionController,
  describeSessionState,
  SIGNAL_LABELS,
};
