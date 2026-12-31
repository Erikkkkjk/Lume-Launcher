// Parser/estatísticas de CSV do PresentMon (console) + classificação de
// erros e decisão de captura/recaptura (puro, testável). Nunca inventa
// dados: sem linhas válidas, retorna null e a UI mostra o MOTIVO exato
// (classifyPresentMonError), nunca um "sem medição" genérico nem um FPS
// plausível.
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
const FRAME_COLS = ['MsBetweenPresents', 'MsBetweenAppStart', 'FrameTime', 'DisplayedTime', 'MsBetweenDisplayChange'];
// opts.processId: descarta linhas de outro PID (defesa se o PresentMon
// capturar além do alvo). Cabeçalho pode não ser a 1ª linha (avisos no
// stdout antes do CSV): procura a linha com coluna de frame.
function parsePresentMonCsv(text, opts = {}) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return { frames: [], columns: [] };
  let headerIdx = -1;
  let header = [];
  let frameIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 10); i++) {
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
  const wantPid = Number(opts.processId) || null;
  const frames = [];
  for (const line of lines.slice(headerIdx + 1)) {
    const cols = splitCsvLine(line);
    const ms = Number(cols[frameIdx]);
    if (!Number.isFinite(ms) || ms <= 0 || ms > 1000) continue;
    if (droppedIdx >= 0 && cols[droppedIdx] === '1') continue;
    const pid = pidIdx >= 0 ? Number(cols[pidIdx]) || null : null;
    if (wantPid && pid && pid !== wantPid) continue;
    frames.push({
      ms,
      cpuBusyMs: cpuIdx >= 0 ? Number(cols[cpuIdx]) || null : null,
      gpuBusyMs: gpuIdx >= 0 ? Number(cols[gpuIdx]) || null : null,
      pid,
      application: appIdx >= 0 ? cols[appIdx] : '',
    });
  }
  return { frames, columns: header };
}
function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p / 100 * sorted.length) - 1));
  return sorted[i];
}
function summarizeFrames(frames) {
  const clean = (frames || []).filter(f => Number.isFinite(f.ms) && f.ms > 0);
  if (clean.length < 30) return null; // amostra curta demais para resumo honesto
  const times = clean.map(f => f.ms);
  const sorted = [...times].sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const worstCount = Math.max(1, Math.floor(times.length * 0.01));
  const worstMean = sorted.slice(-worstCount).reduce((a, b) => a + b, 0) / worstCount;
  const median = percentile(sorted, 50);
  const stutters = times.filter(ms => ms > median * 2 && ms > 25).length;
  const avg = key => {
    const vals = clean.map(f => f[key]).filter(v => Number.isFinite(v));
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  const cpuBusy = avg('cpuBusyMs'); const gpuBusy = avg('gpuBusyMs');
  return {
    frameCount: clean.length,
    durationSeconds: Math.round(times.reduce((a, b) => a + b, 0) / 1000),
    avgFps: Math.round(1000 / mean),
    onePercentLowFps: Math.round(1000 / worstMean),
    minFpsApprox: Math.round(1000 / percentile(sorted, 99.9)),
    avgFrameMs: Math.round(mean * 10) / 10,
    p95FrameMs: Math.round(percentile(sorted, 95) * 10) / 10,
    stutterCount: stutters,
    cpuBusyRatio: cpuBusy != null ? Math.round(cpuBusy / mean * 100) / 100 : null,
    gpuBusyRatio: gpuBusy != null ? Math.round(gpuBusy / mean * 100) / 100 : null,
  };
}
// FPS ao vivo p/ overlay: média dos últimos quadros; null sem amostra.
function rollingFps(frames, windowSize = 120) {
  const recent = (frames || []).slice(-windowSize).filter(f => Number.isFinite(f.ms) && f.ms > 0);
  if (recent.length < 10) return null;
  const mean = recent.reduce((a, f) => a + f.ms, 0) / recent.length;
  return { fps: Math.round(1000 / mean), frameMs: Math.round(mean * 10) / 10 };
}
function performanceTips(s, errorReason) {
  if (!s) {
    if (errorReason) return [errorReason];
    return ['Medição indisponível nesta sessão. Abra o jogo pelo launcher, jogue alguns minutos e feche o jogo para gerar o resumo.'];
  }
  const tips = [];
  const lowRatio = s.onePercentLowFps / Math.max(1, s.avgFps);
  if (s.avgFps >= 60 && lowRatio >= 0.75 && s.stutterCount <= Math.max(3, s.frameCount * 0.002)) {
    tips.push('Desempenho já está bom e estável. Não precisa mexer nas configurações.');
  }
  if (s.gpuBusyRatio != null && s.gpuBusyRatio >= 0.92) {
    tips.push('GPU no limite: baixe resolução/escala, sombras ou reflexos, ou ligue DLSS/FSR/XeSS em Qualidade.');
  }
  if (s.cpuBusyRatio != null && s.cpuBusyRatio >= 0.92 && (s.gpuBusyRatio == null || s.gpuBusyRatio < 0.85)) {
    tips.push('CPU no limite: feche apps em segundo plano, reduza distância de visão/população e use o plano Alto desempenho.');
  }
  if (lowRatio < 0.6) {
    tips.push('1% low bem abaixo da média (travadinhas): reduza texturas, instale em SSD e feche gravações/overlays extras.');
  }
  if (s.stutterCount > Math.max(10, s.frameCount * 0.005)) {
    tips.push('Muitos quadros lentos: atualize o driver de vídeo e limite o FPS um pouco abaixo da média.');
  }
  if (s.avgFps < 30) {
    tips.push('Abaixo de 30 FPS: baixe resolução/escala e a predefinição gráfica; depois suba um item por vez.');
  } else if (s.avgFps < 60 && !tips.length) {
    tips.push('Para chegar perto de 60 FPS, reduza sombras, reflexos e oclusão de ambiente.');
  }
  if (!tips.length) tips.push('Desempenho equilibrado: há margem p/ subir um nível gráfico, ou reduza sombras/reflexos p/ mais FPS.');
  return tips;
}

// ---------- comando do PresentMon ----------
function buildPresentMonArgs(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return null;
  return ['--process_id', String(n), '--output_stdout',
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
const ERROR_PATTERNS = [
  ['no-admin',
    /(administrator|elevat|access (is )?denied|permission denied|privilege|0x80070005|0xc0000022|error_access_denied|se_debug|requires? admin)/i,
    'O PresentMon não conseguiu ler os eventos ETW por falta de permissão de administrador.',
    'Tempo e conquistas seguem contando; só o FPS fica sem medição. Nas configurações dá p/ reabrir como administrador.',
    false, true],
  ['etw-busy',
    /(already (exists|in use|running)|another (instance|session|presentmon)|session.*already|0x800700b7|error_already_exists|etw.*(busy|in use))/i,
    'A sessão ETW do PresentMon já está em uso (outro PresentMon/monitor de FPS aberto ou sessão anterior que não fechou).',
    'Feche outros monitores de FPS/overlays e tente de novo; o Lume tenta reiniciar a medição sozinho algumas vezes.',
    true, false],
  ['process-not-found',
    /(no such process|process (not found|does not exist|exited|terminated)|invalid (process|pid)|could not find.*process|failed to find.*process)/i,
    'O processo do jogo sumiu antes de o PresentMon começar a capturar (troca de PID do launcher para o jogo ou jogo fechado).',
    'O Lume recaptura sozinho quando o processo principal aparecer de novo.',
    true, false],
  ['etw-failed',
    /(etw|trace session|starttrace|failed to start.*(trace|session|capture)|0x800705aa|0xc0000035)/i,
    'O PresentMon falhou ao iniciar a sessão ETW do Windows.',
    'Se persistir, abra o Lume Launcher como administrador e feche outros monitores de FPS.',
    true, false],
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
function classifyPresentMonErrorInner(input = {}) {
  const stderr = String(input.stderr || '');
  const stdout = String(input.stdout || '');
  const spawnError = input.spawnError || input.error || null;
  const exitCode = input.exitCode ?? input.code ?? null;
  const frameCount = Number(input.frameCount ?? input.framesCaptured ?? 0) || 0;
  const hay = `${stderr}\n${stdout}\n${spawnError ? (spawnError.message || spawnError) : ''}`;
  const excerpt = (stderr || stdout).trim().replace(/\s+/g, ' ').slice(0, 300);

  if (input.presentMonFound === false || input.exeExists === false
    || (spawnError && (spawnError.code === 'ENOENT' || /enoent|not found/i.test(String(spawnError.message || spawnError))))) {
    return {
      code: 'presentmon-missing',
      reason: 'Medição indisponível: o PresentMon.exe não foi encontrado no pacote do Lume Launcher.',
      hint: 'Reinstale/atualize o Lume Launcher para restaurar o PresentMon incluído.',
      retryable: false, fatal: true,
    };
  }
  if (!Number(input.pid) && input.pid !== undefined && input.pid !== null && input.pid !== '') {
    return {
      code: 'waiting-process',
      reason: 'Aguardando o processo principal do jogo para iniciar a medição de FPS.',
      hint: '', retryable: true, fatal: false,
    };
  }
  for (const [code, re, reason, hint, retryable, fatal] of ERROR_PATTERNS) {
    if (re.test(hay)) return { code, reason, hint, retryable, fatal, excerpt };
  }
  if (spawnError) {
    return {
      code: 'spawn-failed',
      reason: `Não foi possível iniciar o PresentMon: ${String(spawnError.message || spawnError).slice(0, 200)}`,
      hint: 'Verifique se o antivírus não bloqueou o PresentMon.exe do pacote.',
      retryable: false, fatal: true, excerpt,
    };
  }
  if (input.signal) {
    return {
      code: 'terminated',
      reason: `O PresentMon foi encerrado pelo sinal ${input.signal} antes de capturar quadros suficientes.`,
      hint: '', retryable: true, fatal: false, excerpt,
    };
  }
  if (frameCount > 0 && frameCount < 30) {
    return {
      code: 'too-few-frames',
      reason: `O PresentMon capturou só ${frameCount} quadro(s) — amostra curta demais para um resumo honesto de FPS.`,
      hint: 'Jogue alguns minutos com o jogo em primeiro plano para gerar o resumo.',
      retryable: false, fatal: false, excerpt,
    };
  }
  if (exitCode === 0 || exitCode === null) {
    // Saiu "bem" sem quadros: processo sem apresentar frames.
    if (input.processAlive) {
      return {
        code: 'no-frames',
        reason: 'O PresentMon rodou, mas o processo do jogo não apresentou quadros (tela cheia exclusiva, jogo minimizado, ainda carregando ou parado no launcher do jogo).',
        hint: 'Use janela sem bordas/tela cheia sem bordas e deixe o jogo em primeiro plano.',
        retryable: true, fatal: false, excerpt,
      };
    }
    return {
      code: 'no-frames',
      reason: 'O PresentMon encerrou sem capturar quadros (o jogo pode ter fechado rápido ou usado tela cheia exclusiva).',
      hint: 'Use janela sem bordas/tela cheia sem bordas e jogue alguns minutos.',
      retryable: false, fatal: false, excerpt,
    };
  }
  return {
    code: 'unknown-exit',
    reason: `O PresentMon encerrou com código ${exitCode} sem capturar quadros suficientes.${excerpt ? ` Saída: ${excerpt}` : ''}`,
    hint: 'Se persistir, abra o Lume Launcher como administrador (o ETW pode exigir) e feche outros monitores de FPS.',
    retryable: true, fatal: false, excerpt,
  };
}
// PresentMon ainda rodando, mas nenhum quadro chegou: motivo p/ overlay
// em vez de "Sem medição ainda" para sempre.
function classifyNoFramesYet({ elapsedMs = 0, frameCount = 0, processAlive = true, graceMs = 20000 } = {}) {
  if (frameCount > 0) return null;
  if (!processAlive) {
    return {
      code: 'waiting-process',
      reason: 'Aguardando o processo principal do jogo para iniciar a medição de FPS.',
      hint: '', retryable: true, fatal: false,
    };
  }
  if (elapsedMs < graceMs) {
    return {
      code: 'starting',
      reason: 'Iniciando medição de FPS com PresentMon…',
      hint: '', retryable: true, fatal: false,
    };
  }
  return {
    code: 'no-frames',
    reason: 'O PresentMon está rodando, mas o processo ainda não apresentou quadros (tela cheia exclusiva, jogo minimizado, ainda carregando ou parado no launcher do jogo).',
    hint: 'Use janela sem bordas/tela cheia sem bordas e deixe o jogo em primeiro plano.',
    retryable: true, fatal: false,
  };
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
    noteProcess(pid, now = Date.now()) {
      const n = Number(pid) || null;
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
      const list = (newFrames || []).filter(f => Number.isFinite(f.ms) && f.ms > 0);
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
      now = Date.now() } = {}) {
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
    status(now = Date.now()) {
      const rolling = rollingFps(frames);
      if (rolling) {
        return {
          fps: rolling.fps, frameMs: rolling.frameMs,
          code: 'measuring',
          reason: 'Medindo com PresentMon (ETW, sem injeção no jogo).',
        };
      }
      if (lastError && lastError.fatal) {
        return { fps: null, frameMs: null, code: lastError.code, reason: lastError.reason, hint: lastError.hint };
      }
      if (!capturingPid) {
        const waiting = classifyNoFramesYet({ processAlive: false });
        return { fps: null, frameMs: null, code: waiting.code, reason: waiting.reason };
      }
      const noFrames = classifyNoFramesYet({
        elapsedMs: captureStartedAt ? now - captureStartedAt : 0,
        frameCount: frames.length, processAlive: true,
      });
      if (noFrames) {
        return { fps: null, frameMs: null, code: noFrames.code, reason: noFrames.reason, hint: noFrames.hint };
      }
      return { fps: null, frameMs: null, code: 'starting', reason: 'Iniciando medição de FPS com PresentMon…' };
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

module.exports = {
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
