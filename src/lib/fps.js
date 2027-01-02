// Parser/estatísticas de CSV do PresentMon (console) + classificação de
// erros e decisão de captura/recaptura (puro, testável). Nunca inventa
// dados: sem linhas válidas, retorna null e a UI mostra o MOTIVO exato
// (classifyPresentMonError), nunca um "sem medição" genérico nem um FPS
// plausível.
const { str, nowMs, min, max, round, floor, fin, num, txt, squash, bool } = require('./text');
function splitCsvLine(line) {
  const out = []; let cur = ''; let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i+1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur); return out.map(s => s.trim());
}
const FRAME_COLS = 'MsBetweenPresents|MsBetweenAppStart|FrameTime|DisplayedTime|MsBetweenDisplayChange'.split('|');
// opts.processId: descarta linhas de outro PID (defesa se o PresentMon
// capturar além do alvo). Cabeçalho pode não ser a 1ª linha (avisos no
// stdout antes do CSV): procura a linha com coluna de frame.
function parsePresentMonCsv(text, opts = {}) {
  const lines = str(text).replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return { frames: [], columns: [] };
  let headerIdx = -1;
  let header = [];
  let frameIdx = -1;
  for (let i = 0; i < min(lines.length, 10); i++) {
    const cols = splitCsvLine(lines[i]);
    const idx = FRAME_COLS.map(c => cols.findIndex(h => h.toLowerCase() === c.toLowerCase()))
      .find(v => v >= 0);
    if (idx !== undefined && idx >= 0) { headerIdx = i; header = cols; frameIdx = idx; break; }
  }
  if (headerIdx < 0 || lines.length - headerIdx < 2) {
    return { frames: [], columns: headerIdx >= 0 ? header : splitCsvLine(lines[0]) };
  }
  const idx = name => header.findIndex(h => h.toLowerCase() === name.toLowerCase());
  const cpuIdx = ['MsCPUBusy', 'CPUBusy'].map(idx).find(i => i >= 0) ?? -1;
  const gpuIdx = ['MsGPUBusy', 'GPUBusy'].map(idx).find(i => i >= 0) ?? -1;
  const droppedIdx = idx('Dropped');
  const pidIdx = ['ProcessID', 'ProcessId', 'PID'].map(idx).find(i => i >= 0) ?? -1;
  const appIdx = idx('Application');
  const wantPid = num(opts.processId) || null;
  const frames = [];
  for (const line of lines.slice(headerIdx + 1)) {
    const cols = splitCsvLine(line);
    const ms = num(cols[frameIdx]);
    if (!fin(ms) || ms <= 0 || ms > 1000) continue;
    if (droppedIdx >= 0 && cols[droppedIdx] === '1') continue;
    const pid = pidIdx >= 0 ? num(cols[pidIdx]) || null : null;
    if (wantPid && pid && pid !== wantPid) continue;
    frames.push({
      ms,
      cpuBusyMs: cpuIdx >= 0 ? num(cols[cpuIdx]) || null : null,
      gpuBusyMs: gpuIdx >= 0 ? num(cols[gpuIdx]) || null : null,
      pid,
      application: appIdx >= 0 ? cols[appIdx] : '',
    });
  }
  return { frames, columns: header };
}
function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = min(sorted.length - 1, max(0, Math.ceil(p / 100 * sorted.length) - 1));
  return sorted[i];
}
const meanOf = vals => vals.reduce((a, b) => a + b, 0) / vals.length;
function summarizeFrames(frames) {
  const clean = (frames || []).filter(f => fin(f.ms) && f.ms > 0);
  if (clean.length < 30) return null; // amostra curta demais para resumo honesto
  const times = clean.map(f => f.ms);
  const sorted = [...times].sort((a, b) => a - b);
  const mean = meanOf(times);
  const worstCount = max(1, floor(times.length * 0.01));
  const worstMean = meanOf(sorted.slice(-worstCount));
  const median = percentile(sorted, 50);
  const stutters = times.filter(ms => ms > median * 2 && ms > 25).length;
  const avg = key => {
    const vals = clean.map(f => f[key]).filter(v => fin(v));
    return vals.length ? meanOf(vals) : null;
  };
  const cpuBusy = avg('cpuBusyMs'); const gpuBusy = avg('gpuBusyMs');
  return {
    frameCount: clean.length,
    avgFps: round(1000 / mean),
    onePercentLowFps: round(1000 / worstMean),
    avgFrameMs: round(mean * 10) / 10,
    stutterCount: stutters,
    cpuBusyRatio: cpuBusy != null ? round(cpuBusy / mean * 100) / 100 : null,
    gpuBusyRatio: gpuBusy != null ? round(gpuBusy / mean * 100) / 100 : null,
  };
}
// FPS ao vivo p/ overlay: média dos últimos quadros; null sem amostra.
function rollingFps(frames, windowSize = 120) {
  const recent = (frames || []).slice(-windowSize).filter(f => fin(f.ms) && f.ms > 0);
  if (recent.length < 10) return null;
  const mean = meanOf(recent.map(f => f.ms));
  return { fps: round(1000 / mean), frameMs: round(mean * 10) / 10 };
}
function performanceTips(s, errorReason) {
  if (!s) {
    if (errorReason) return [errorReason];
    return ['Medição indisponível.'];
  }
  const tips = [];
  const lowRatio = s.onePercentLowFps / max(1, s.avgFps);
  if (s.avgFps >= 60 && lowRatio >= 0.75 && s.stutterCount <= max(3, s.frameCount * 0.002)) {
    tips.push('Bom e estável.');
  }
  if (s.gpuBusyRatio != null && s.gpuBusyRatio >= 0.92) {
    tips.push('GPU no limite: baixe resolução ou ligue DLSS/FSR.');
  }
  if (s.cpuBusyRatio != null && s.cpuBusyRatio >= 0.92 && (s.gpuBusyRatio == null || s.gpuBusyRatio < 0.85)) {
    tips.push('CPU no limite: feche apps, reduza a distância.');
  }
  if (lowRatio < 0.6) {
    tips.push('1% low baixo: reduza texturas, feche overlays.');
  }
  if (s.stutterCount > max(10, s.frameCount * 0.005)) {
    tips.push('Quadros lentos: atualize o driver.');
  }
  if (s.avgFps < 30) {
    tips.push('<30 FPS: baixe resolução/qualidade.');
  } else if (s.avgFps < 60 && !tips.length) {
    tips.push('P/ 60 FPS, reduza sombras/reflexos.');
  }
  if (!tips.length) tips.push('Equilibrado.');
  return tips;
}

// ---------- comando do PresentMon ----------
function buildPresentMonArgs(pid) {
  const n = num(pid);
  if (!Number.isInteger(n) || n <= 0) return null;
  return ['--process_id', txt(n), '--output_stdout',
    '--terminate_on_proc_exit', '--no_console_stats'];
}
function buildPresentMonCommand({ exe, pid } = {}) {
  const args = buildPresentMonArgs(pid);
  if (!exe || !args) return null;
  return { file: exe, args };
}

// ---------- classificação de erro (motivo exato em pt-BR) ----------
// Entrada: { stderr, stdout, exitCode/code, signal, spawnError/error,
//   presentMonFound/exeExists, pid, processAlive, frameCount/framesCaptured,
//   elapsedMs } — tudo opcional; usa o que o main tiver.
// Saída: { code, reason, hint, retryable, fatal }
//   retryable = vale reiniciar o PresentMon na mesma sessão;
//   fatal     = reiniciar não resolve (admin/ausente): parar de tentar
//               até a próxima sessão e mostrar o motivo.
// A ordem importa: ausência/admin antes do ETW genérico.
const ADMIN_HINT = 'Abra como administrador e feche monitores de FPS.';
const BORDERLESS_HINT = 'Use janela sem bordas.';
const ERROR_PATTERNS = [
  ['no-admin',
    /(admin|elevat|access (is )?denied|permission denied|privilege|0x80070005|0xc0000022|se_debug)/i,
    'Sem permissão de administrador (ETW).',
    'Só o FPS sem medição. Reabra como administrador.',
    false, true],
  ['etw-busy',
    /(already[_ ](exists|in use|running)|another (instance|session|presentmon)|session.*already|0x800700b7|etw.*(busy|in use))/i,
    'ETW já está em uso (outro monitor aberto).',
    'Feche monitores de FPS; tento de novo.',
    true, false],
  ['process-not-found',
    /(no such process|process (not found|does not exist|exited|terminated)|invalid (process|pid)|(could not|failed to) find.*process)/i,
    'Processo sumiu antes da captura.',
    'Recapturo quando ele aparecer.',
    true, false],
  ['etw-failed',
    /(etw|trace session|starttrace|failed to start.*(trace|session|capture)|0x800705aa|0xc0000035)/i,
    'PresentMon falhou na sessão ETW.',
    ADMIN_HINT, true, false],
];
// Diagnóstico (v0.5.0): o observador de F9 (GetAsyncKeyState) NÃO
// precisa de admin — quem exige é o PresentMon/ETW (sessão de trace do
// Windows pede administrador ou o grupo "Performance Log Users").
// Não há caminho sem admin embutido: o PresentMon tem
// --restart_as_admin, mas ele pediria UAC a cada captura, então nunca
// é usado sozinho. Sem elevação, o overlay segue com tempo/conquistas
// e só o FPS fica indisponível, com needsElevation=true p/ a UI
// oferecer o IPC 'fps:request-elevation' (só a pedido do usuário).
function classifyPresentMonError(input = {}) {
  const r = classifyPresentMonErrorInner(input);
  return { ...r, needsElevation: r.code === 'no-admin' };
}
const WAITING_PROCESS = 'Aguardando o processo p/ medir FPS.';
function pmError(code, reason, hint, retryable, fatal, excerpt) {
  const out = { code, reason, hint, retryable, fatal };
  if (excerpt !== undefined) out.excerpt = excerpt;
  return out;
}
function classifyPresentMonErrorInner(input = {}) {
  const stderr = str(input.stderr);
  const stdout = str(input.stdout);
  const spawnError = input.spawnError || input.error || null;
  const exitCode = input.exitCode ?? input.code ?? null;
  const frameCount = num(input.frameCount ?? input.framesCaptured ?? 0) || 0;
  const hay = `${stderr}\n${stdout}\n${spawnError ? (spawnError.message || spawnError) : ''}`;
  const excerpt = squash((stderr || stdout).trim()).slice(0, 300);

  if (input.presentMonFound === false || input.exeExists === false
    || (spawnError && (spawnError.code === 'ENOENT' || /enoent|not found/i.test(txt(spawnError.message || spawnError))))) {
    return pmError('presentmon-missing',
      'PresentMon.exe não encontrado.',
      'Atualize o Lume p/ restaurar.', false, true);
  }
  if (!num(input.pid) && input.pid !== undefined && input.pid !== null && input.pid !== '') {
    return pmError('waiting-process', WAITING_PROCESS, '', true, false);
  }
  for (const [code, re, reason, hint, retryable, fatal] of ERROR_PATTERNS) {
    if (re.test(hay)) return pmError(code, reason, hint, retryable, fatal, excerpt);
  }
  if (spawnError) {
    return pmError('spawn-failed',
      `Falha ao iniciar o PresentMon: ${txt(spawnError.message || spawnError).slice(0, 200)}`,
      'Veja se o antivírus bloqueou.', false, true, excerpt);
  }
  if (input.signal) {
    return pmError('terminated',
      `Encerrado pelo sinal ${input.signal} sem quadros.`,
      '', true, false, excerpt);
  }
  if (frameCount > 0 && frameCount < 30) {
    return pmError('too-few-frames',
      `Só ${frameCount} quadro(s) — amostra curta.`,
      'Jogue minutos em primeiro plano.', false, false, excerpt);
  }
  if (exitCode === 0 || exitCode === null) {
    // Saiu "bem" sem quadros: processo sem apresentar frames.
    if (input.processAlive) {
      return pmError('no-frames',
        'Não apresentou quadros (minimizado).',
        BORDERLESS_HINT, true, false, excerpt);
    }
    return pmError('no-frames',
      'Encerrou sem quadros (fechou rápido?).',
      'Use janela sem bordas e jogue minutos.', false, false, excerpt);
  }
  return pmError('unknown-exit',
    `Encerrou (código ${exitCode}) sem quadros.${excerpt ? ` Saída: ${excerpt}` : ''}`,
    ADMIN_HINT, true, false, excerpt);
}
// PresentMon ainda rodando, mas nenhum quadro chegou: motivo p/ overlay
// em vez de "Sem medição ainda" para sempre.
function classifyNoFramesYet({ elapsedMs = 0, frameCount = 0, processAlive = true, graceMs = 20000 } = {}) {
  if (frameCount > 0) return null;
  if (!processAlive) {
    return pmError('waiting-process', WAITING_PROCESS, '', true, false);
  }
  if (elapsedMs < graceMs) {
    return pmError('starting', 'Medindo FPS…', '', true, false);
  }
  return pmError('no-frames',
    'Rodando, mas não apresentou quadros.',
    BORDERLESS_HINT, true, false);
}

// ---------- controlador de captura (decisões puras) ----------
// O main spawna/mata o PresentMon; aqui ficam as decisões: quando
// (re)iniciar, quando desistir e qual motivo mostrar. Quadros de todos
// os segmentos (troca de PID) somam no mesmo resumo da sessão.
function createFpsCaptureController({ maxRestarts = 10, restartDelayMs = 3000 } = {}) {
  let capturingPid = null;
  let captureStartedAt = null;
  let restarts = 0;
  let lastError = null;
  let frames = [];
  let segments = [];
  return {
    get capturingPid() { return capturingPid; },
    get restarts() { return restarts; },
    get lastError() { return lastError; },
    get frames() { return frames; },
    get segments() { return segments; },
    get frameCount() { return frames.length; },
    // Processo principal (novo) conhecido: decide start/restart/none.
    noteProcess(pid, now = nowMs()) {
      const n = num(pid) || null;
      if (!n) return { action: 'none', pid: null, reason: 'waiting-process' };
      if (capturingPid === n) return { action: 'none', pid: n, reason: 'already-capturing' };
      const previousPid = capturingPid;
      capturingPid = n;
      captureStartedAt = now;
      restarts = 0;
      if (lastError && !lastError.fatal) lastError = null;
      segments.push({ pid: n, startedAt: now, frameCount: 0 });
      return {
        action: previousPid ? 'restart' : 'start',
        pid: n, previousPid,
        args: buildPresentMonArgs(n),
        reason: previousPid ? 'pid-changed' : 'process-found',
      };
    },
    // Principal sumiu (ajudante mantém a sessão): captura para e espera
    // o próximo PID; quadros já coletados ficam.
    noteProcessGone() {
      const previousPid = capturingPid;
      capturingPid = null;
      captureStartedAt = null;
      return { action: previousPid ? 'stop' : 'none', previousPid, reason: 'process-gone' };
    },
    addFrames(newFrames) {
      const list = (newFrames || []).filter(f => fin(f.ms) && f.ms > 0);
      frames.push(...list);
      const seg = segments[segments.length - 1];
      if (seg) seg.frameCount += list.length;
      return frames.length;
    },
    // PresentMon encerrou: classifica e decide reiniciar ou desistir.
    // processAlive = jogo ainda vivo (pela sessão); sessionActive=false
    // (sessão acabando) nunca reinicia nem marca erro novo.
    noteExit({ code = null, signal = null, stderr = '', spawnError = null,
      presentMonFound = true, processAlive = false, sessionActive = true,
      now = nowMs() } = {}) {
      const classified = classifyPresentMonError({
        stderr, exitCode: code, signal, spawnError, presentMonFound,
        pid: capturingPid, processAlive, frameCount: frames.length,
      });
      const wasCapturingPid = capturingPid;
      if (!sessionActive) {
        capturingPid = null;
        return { action: 'none', reason: 'session-ended', error: frames.length >= 30 ? null : classified };
      }
      if (frames.length >= 30 && !processAlive) {
        capturingPid = null;
        return { action: 'none', reason: 'enough-frames', error: null };
      }
      lastError = classified;
      if (!classified.retryable || classified.fatal || !processAlive || !wasCapturingPid) {
        capturingPid = null;
        return { action: 'give-up', reason: classified.code, error: classified };
      }
      if (restarts >= maxRestarts) {
        capturingPid = null;
        return { action: 'give-up', reason: 'restart-limit', error: classified };
      }
      restarts += 1;
      captureStartedAt = now + restartDelayMs;
      return {
        action: 'restart', pid: wasCapturingPid, delayMs: restartDelayMs,
        attempt: restarts, maxRestarts, reason: classified.code, error: classified,
        args: buildPresentMonArgs(wasCapturingPid),
      };
    },
    // Texto p/ overlay: medindo / iniciando / motivo exato. Nunca FPS
    // inventado: sem quadros, fps=null.
    status(now = nowMs()) {
      const rolling = rollingFps(frames);
      if (rolling) {
        return { ...rolling, code: 'measuring', reason: 'Medindo (ETW).' };
      }
      const none = (code, reason, hint) =>
        ({ fps: null, frameMs: null, code, reason, ...(hint ? { hint } : {}) });
      if (lastError && lastError.fatal) {
        return none(lastError.code, lastError.reason, lastError.hint);
      }
      if (!capturingPid) {
        const waiting = classifyNoFramesYet({ processAlive: false });
        return none(waiting.code, waiting.reason);
      }
      const noFrames = classifyNoFramesYet({
        elapsedMs: captureStartedAt ? now - captureStartedAt : 0,
        frameCount: frames.length, processAlive: true,
      });
      return noFrames ? none(noFrames.code, noFrames.reason, noFrames.hint)
        : none('starting', 'Medindo FPS…');
    },
    summary() { return summarizeFrames(frames); },
    // Erro final p/ resumo: null se houve resumo; senão o motivo exato.
    finalError() {
      if (summarizeFrames(frames)) return null;
      if (lastError) return lastError.reason;
      return classifyPresentMonError({ exitCode: 0, frameCount: frames.length }).reason;
    },
  };
}

// ---------- elevação sem fechar o launcher (v0.5.4) ----------
// Bug real: o botão fechava o launcher e relançava elevado; UAC
// cancelado/falho = launcher fechado e nada permitido. Agora quem
// eleva é um ajudante filho: um PowerShell comum pede UAC p/ um
// PowerShell elevado que (1) põe o usuário no grupo "Performance Log
// Users" (SID S-1-5-32-559, vale após sair/entrar no Windows) e
// (2) se há jogo em sessão, já sobe o PresentMon elevado gravando o
// CSV num arquivo que o launcher (sem admin) só lê. O launcher nunca
// fecha; recusar o UAC vira mensagem e tudo segue como estava.
const psQuote = s => `'${txt(s).replace(/'/g, "''")}'`;
function buildElevatedCaptureCommand({ exe, pid, outputFile, markerFile, userName } = {}) {
  if (!exe || !outputFile || !markerFile) return null;
  const n = num(pid);
  const pmArgs = Number.isInteger(n) && n > 0
    ? `--process_id ${n} --output_file ${psQuote(outputFile)}`
      + ' --terminate_on_proc_exit --no_console_stats'
    : '';
  // Script elevado: grava o marcador SEMPRE (ok ou erro), p/ o main
  // saber o resultado sem depender de stdout de processo elevado.
  const elevated = [
    `$r=@{ok=$true;group='';pmPid=0;error=''}`,
    `try{$g=Get-LocalGroup -SID 'S-1-5-32-559' -ea Stop;`
      + `Add-LocalGroupMember -Group $g -Member ${psQuote(userName || '$env:USERNAME')} -ea Stop;$r.group='added'}`
      + `catch{if($_.Exception.Message -match 'already|já|membro'){$r.group='already'}else{$r.group='failed'}}`,
    pmArgs
      ? `try{$p=Start-Process ${psQuote(exe)} -ArgumentList ${psQuote(pmArgs)}`
        + ` -WindowStyle Hidden -PassThru -ea Stop;$r.pmPid=$p.Id}`
        + `catch{$r.ok=$false;$r.error=$_.Exception.Message}`
      : '',
    `$r|ConvertTo-Json|Set-Content -LiteralPath ${psQuote(markerFile)} -Encoding UTF8`,
  ].filter(Boolean).join(';');
  const encoded = Buffer.from(elevated, 'utf16le').toString('base64');
  // Wrapper comum: Start-Process -Verb RunAs lança exceção se o UAC
  // for recusado — aí grava o marcador de recusa e sai com código 3.
  const wrapper = `try{Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden`
    + ` -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${encoded}' -ea Stop}`
    + `catch{@{ok=$false;denied=$true;error=$_.Exception.Message}|ConvertTo-Json`
    + `|Set-Content -LiteralPath ${psQuote(markerFile)} -Encoding UTF8;exit 3}`;
  return { file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command', wrapper] };
}
// Marcador do ajudante -> decisão p/ UI. Sem marcador = desconhecido
// (nunca "permitido" por chute).
function parseElevationMarker(text) {
  let data = null;
  try { data = JSON.parse(str(text).replace(/^﻿/, '')); } catch {}
  if (!data || typeof data !== 'object') {
    return { ok: false, denied: false, group: '', pmPid: 0,
      message: 'Não deu p/ confirmar a permissão. Tente de novo.' };
  }
  if (data.denied || data.ok === false) {
    return { ok: false, denied: bool(data.denied), group: data.group || '',
      pmPid: num(data.pmPid) || 0,
      message: data.denied
        ? 'Permissão recusada no Windows. O launcher segue aberto; só o FPS fica sem medição.'
        : 'Não deu p/ permitir a medição agora. O launcher segue aberto.' };
  }
  return { ok: true, denied: false, group: data.group || '',
    pmPid: num(data.pmPid) || 0,
    message: num(data.pmPid)
      ? 'Medição permitida: medindo o FPS desta sessão.'
      : 'Medição permitida. Se o FPS não aparecer, saia e entre no Windows uma vez.' };
}

module.exports = {
  buildElevatedCaptureCommand,
  parseElevationMarker,
  parsePresentMonCsv,
  summarizeFrames,
  rollingFps,
  performanceTips,
  splitCsvLine,
  buildPresentMonArgs,
  buildPresentMonCommand,
  classifyPresentMonError,
  classifyNoFramesYet,
  createFpsCaptureController,
};
