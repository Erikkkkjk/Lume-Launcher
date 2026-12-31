// Observador da tecla F9 durante a sessão de jogo (puro, testável).
//
// Por que existe: no PC do Erik o globalShortcut do Electron consta
// "registrado", mas o aperto de F9 dentro do jogo não chega ao launcher.
// O caminho alternativo é um processo auxiliar leve (PowerShell) que só
// OBSERVA o estado físico da tecla com GetAsyncKeyState (user32), em loop
// curto, e imprime uma linha no stdout a cada borda de descida (apertou).
// Sem injeção no jogo e sem hook global invasivo (nada de
// SetWindowsHookEx): é leitura de estado, igual ao que o próprio Windows
// expõe para qualquer programa. O main lê as linhas, deduplica com o
// globalShortcut (que continua como reserva) e alterna o overlay —
// mas SÓ com sessão de jogo ativa, INCLUSIVE sessão ainda "aguardando o
// processo aparecer" (o overlay precisa abrir justamente aí, p/ mostrar
// o estado; era o caso do print do ZZZ).
//
// Este módulo não spawna nada: ele monta o script/comando, parseia as
// linhas do stdout e decide (gate de dedupe + trava de sessão +
// supervisão de reinício). Quem spawna/mata o processo é o main.js, no
// começo/fim da sessão.
//
// v0.4.5, correções do que podia impedir a detecção:
// - stdout sem buffering: o script troca o Console.Out por um
//   StreamWriter com AutoFlush (o [Console]::Out padrão do PowerShell
//   com saída redirecionada pode segurar linhas) e continua dando Flush.
// - erro dentro do loop não mata mais o observador em silêncio: emite
//   LUME_F9_ERROR <msg> e segue; Add-Type barrado também emite a linha.
// - heartbeat LUME_F9_ALIVE a cada ~5s: o main distingue "observador
//   vivo, ninguém apertou" de "observador morreu/buffer travado".
// - supervisão pura (createF9WatcherSupervisor): classifica a morte do
//   observador em watcherError exato em pt-BR e decide reiniciar com
//   backoff (sessão ativa, inclusive aguardando processo) ou desistir
//   (erro determinístico: PowerShell ausente, Add-Type barrado).
// - gate: aperto rápido de fechar (soltou e apertou de novo) não é mais
//   engolido pela janela de silêncio quando o observador viu a subida
//   da tecla (UP); dedupe entre fontes e anti-repetição continuam.

const F9_VK = 0x78; // VK_F9
const LINE_READY = 'LUME_F9_READY';
const LINE_DOWN = 'LUME_F9_DOWN';
const LINE_UP = 'LUME_F9_UP';
const LINE_ALIVE = 'LUME_F9_ALIVE';
const LINE_ERROR = 'LUME_F9_ERROR';

// Uma linha do stdout do observador -> evento, ou null para ruído
// (banner do PowerShell, linha vazia, aviso qualquer). Estrito de
// propósito: só as linhas combinadas contam.
function parseF9WatcherLine(line) {
  const text = String(line == null ? '' : line).trim();
  if (text === LINE_READY) return { type: 'ready' };
  if (text === LINE_DOWN) return { type: 'down' };
  if (text === LINE_UP) return { type: 'up' };
  if (text === LINE_ALIVE) return { type: 'alive' };
  if (text === LINE_ERROR || text.startsWith(`${LINE_ERROR} `)) {
    return { type: 'error', message: text.slice(LINE_ERROR.length).trim() };
  }
  return null;
}

// Buffer de linhas p/ o stdout: chunks podem partir uma linha no meio ou
// trazer várias de uma vez (CRLF ou LF). push(chunk) -> eventos da vez.
function createF9LineBuffer() {
  let pending = '';
  return {
    push(chunk) {
      pending += String(chunk == null ? '' : chunk);
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      const events = [];
      for (const line of lines) {
        const ev = parseF9WatcherLine(line);
        if (ev) events.push(ev);
      }
      return events;
    },
    // Resto sem quebra de linha (diagnóstico; evento válido sempre vem
    // com quebra, porque o script usa WriteLine + Flush).
    get pending() { return pending; },
  };
}

// Gate de dedupe/debounce entre as fontes do F9 (globalShortcut e
// observador): um mesmo aperto físico visto pelas duas fontes alterna o
// overlay UMA vez só, segurar a tecla não fica alternando, mas abrir e
// fechar rápido de propósito funciona.
// - dedupeMs: duplicata de outra fonte logo após um aperto aceito é o
//   MESMO aperto físico -> rejeitada.
// - windowMs (silêncio): repetição automática da tecla segurada (o
//   globalShortcut dispara repetido sem UP) só volta a valer após esse
//   silêncio desde o último evento; evento rejeitado renova o silêncio.
// - Se o observador viu a subida (noteUp) desde o último aperto aceito,
//   o próximo DOWN é aperto novo de verdade: aceito após minIntervalMs,
//   mesmo dentro da janela de silêncio. (Na v0.4.4 esse aperto rápido
//   de fechar era engolido e ainda renovava o bloqueio — parecia que o
//   F9 "não fechava".)
function createF9ToggleGate({ windowMs = 500, dedupeMs = 250, minIntervalMs = 150 } = {}) {
  const window_ = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : 500;
  const dedupe = Number.isFinite(dedupeMs) && dedupeMs >= 0 ? Math.min(dedupeMs, window_) : 250;
  const minInterval = Number.isFinite(minIntervalMs) && minIntervalMs >= 0 ? minIntervalMs : 150;
  let lastEventAt = null;
  let lastAcceptedAt = null;
  let lastSource = '';
  let lastUpAt = null;
  let upSinceAccepted = false;
  return {
    windowMs: window_,
    dedupeMs: dedupe,
    get lastAcceptedAt() { return lastAcceptedAt; },
    get lastSource() { return lastSource; },
    get lastUpAt() { return lastUpAt; },
    noteUp(now = Date.now()) {
      const at = Number.isFinite(now) ? now : Date.now();
      lastUpAt = at;
      if (lastAcceptedAt === null || at >= lastAcceptedAt) upSinceAccepted = true;
    },
    tryAccept(source, now = Date.now()) {
      const at = Number.isFinite(now) ? now : Date.now();
      const src = String(source || '');
      const sinceAccepted = lastAcceptedAt === null ? Infinity : at - lastAcceptedAt;
      const sinceEvent = lastEventAt === null ? Infinity : at - lastEventAt;
      let accept = false;
      if (lastAcceptedAt === null) accept = true;
      // Aperto novo após subida: mesma fonte pode ser rápido; outra
      // fonte dentro do dedupe ainda pode ser duplicata atrasada.
      else if (upSinceAccepted && sinceAccepted >= minInterval
        && (src === lastSource || sinceAccepted >= dedupe)) accept = true;
      else if (sinceAccepted < dedupe && src !== lastSource) accept = false; // duplicata
      else if (sinceEvent >= window_) accept = true; // silêncio suficiente
      lastEventAt = at; // evento rejeitado também renova o silêncio
      if (!accept) return false;
      lastAcceptedAt = at;
      lastSource = src;
      upSinceAccepted = false;
      return true;
    },
    reset() {
      lastEventAt = null;
      lastAcceptedAt = null;
      lastSource = '';
      lastUpAt = null;
      upSinceAccepted = false;
    },
  };
}

// Overlay/observador só existem durante sessão de jogo ativa. Sessão
// "aguardando processo" (waiting, sem PID ainda) CONTA como ativa: é
// quando o Erik mais precisa abrir o overlay p/ ver o estado. Sessão
// encerrando/encerrada/notfound ou inexistente: F9 não abre nada e o
// observador não deve existir.
function canOpenOverlay(session) {
  if (!session || session.finishing || !session.gameId) return false;
  const state = session.state || session.status;
  if (state === 'ended' || state === 'notfound' || state === 'finishing' || state === 'replaced') return false;
  return true;
}
const shouldRunF9Watcher = canOpenOverlay;
// Overlay abre sozinho UMA vez por sessão, quando o processo do jogo
// confirma; depois quem manda é o F9 — fechar no F9 não faz o poll
// reabrir (a flag fica marcada na sessão até ela acabar).
function shouldAutoShowOverlay(session, confirmed) {
  return Boolean(session && confirmed && !session.overlayShownOnce
    && canOpenOverlay(session));
}

// Decisão completa de um evento de F9, na ordem certa: primeiro a trava
// de sessão (aperto sem sessão NÃO consome o gate, então não bloqueia o
// primeiro aperto de verdade quando o jogo abrir), depois o dedupe.
// eventType 'up' só registra a subida no gate (nunca alterna).
function decideF9Toggle({ session, source, now = Date.now(), gate, eventType = 'down' } = {}) {
  if (eventType === 'up') {
    if (gate && typeof gate.noteUp === 'function') gate.noteUp(now);
    return { toggle: false, reason: 'key-up' };
  }
  if (!canOpenOverlay(session)) return { toggle: false, reason: 'no-session' };
  if (gate && !gate.tryAccept(source, now)) return { toggle: false, reason: 'debounced' };
  return { toggle: true, reason: 'ok' };
}

// Classificação da morte/falha do observador -> watcherError exato +
// decisão de reinício. Determinístico (não adianta reiniciar igual):
// PowerShell ausente, Add-Type/compilação barrada, política de execução.
// Transitório: morreu depois de pronto, saiu cedo sem erro claro.
function classifyF9WatcherFailure({
  code = null, signal = null, stderr = '', spawnError = null,
  ready = false, runtimeMs = null, attempts = 0, maxAttempts = 3,
  sessionActive = true,
} = {}) {
  const errText = `${stderr || ''} ${spawnError ? (spawnError.message || spawnError) : ''}`;
  const excerpt = String(stderr || '').trim().replace(/\s+/g, ' ').slice(0, 300);
  let kind;
  let watcherError;
  let deterministic = false;
  if (spawnError && (spawnError.code === 'ENOENT' || /enoent/i.test(errText))) {
    kind = 'powershell-missing';
    watcherError = 'Observador F9 não iniciou: powershell.exe não encontrado. Seguindo só com o atalho global.';
    deterministic = true;
  } else if (/executionpolicy|execution policy|não pode ser carregado|not digitally signed/i.test(errText)) {
    kind = 'execution-policy';
    watcherError = 'Observador F9 barrado pela política de execução do PowerShell. Seguindo só com o atalho global.';
    deterministic = true;
  } else if (/add-type|compil|csc\.exe|type.*not found|unable to find type|lumeF9key/i.test(errText)) {
    kind = 'addtype-failed';
    watcherError = `Observador F9 não conseguiu compilar o leitor de tecla (Add-Type)${excerpt ? `: ${excerpt}` : ''}. Seguindo só com o atalho global.`;
    deterministic = true;
  } else if (spawnError) {
    kind = 'spawn-failed';
    watcherError = `Observador F9 falhou ao iniciar: ${String(spawnError.message || spawnError).slice(0, 200)}. Seguindo só com o atalho global.`;
  } else if (!ready && (runtimeMs == null || runtimeMs < 3000)) {
    kind = 'exited-early';
    watcherError = `Observador F9 encerrou antes de ficar pronto (código ${code})${excerpt ? `: ${excerpt}` : ''}.`;
  } else {
    kind = 'exited';
    watcherError = `Observador F9 encerrou (código ${code}${signal ? `, sinal ${signal}` : ''})${excerpt ? `: ${excerpt}` : ''}.`;
  }
  const shouldRestart = Boolean(sessionActive && !deterministic && attempts < maxAttempts);
  return {
    kind,
    watcherError: shouldRestart
      ? `${watcherError} Reiniciando o observador (${attempts + 1}/${maxAttempts})…`
      : watcherError,
    shouldRestart,
    delayMs: shouldRestart ? Math.min(8000, 1000 * 2 ** attempts) : 0,
    deterministic,
  };
}

// Supervisor puro: o main avisa start/ready/alive/exit e executa a
// decisão (reiniciar após delayMs se a sessão continuar ativa). Também
// detecta silêncio: sem READY/ALIVE por silenceMs, o observador está
// travado ou o stdout bufferizou — watcherError diz isso em vez de
// fingir que está tudo bem.
function createF9WatcherSupervisor({ maxAttempts = 3, silenceMs = 15000 } = {}) {
  let attempts = 0;
  let startedAt = null;
  let ready = false;
  let lastLineAt = null;
  let watcherError = '';
  return {
    get attempts() { return attempts; },
    get ready() { return ready; },
    get watcherError() { return watcherError; },
    get lastLineAt() { return lastLineAt; },
    noteStart(now = Date.now()) {
      startedAt = now;
      ready = false;
      lastLineAt = null;
      watcherError = '';
      return { watcherError };
    },
    noteEvent(event, now = Date.now()) {
      if (!event) return { watcherError };
      lastLineAt = now;
      if (event.type === 'ready') { ready = true; watcherError = ''; }
      if (event.type === 'error') {
        watcherError = `Observador F9 relatou erro: ${event.message || 'sem detalhe'}.`;
      }
      return { watcherError, ready };
    },
    noteExit(input = {}, now = Date.now()) {
      const runtimeMs = input.runtimeMs ?? (startedAt != null ? now - startedAt : null);
      // Viveu bastante antes de morrer: não é loop de crash, zera a conta.
      if (runtimeMs != null && runtimeMs > 60000) attempts = 0;
      const decision = classifyF9WatcherFailure({
        ...input,
        ready,
        runtimeMs,
        attempts,
        maxAttempts,
      });
      if (decision.shouldRestart) attempts += 1;
      watcherError = decision.watcherError;
      ready = false;
      return decision;
    },
    // Chamar no poll da sessão: silêncio longo = diagnóstico, não morte
    // automática (o main decide matar/reiniciar; aqui só o motivo).
    checkSilence(now = Date.now()) {
      if (startedAt == null) return { silent: false, watcherError };
      const reference = lastLineAt ?? startedAt;
      if (now - reference < silenceMs) return { silent: false, watcherError };
      watcherError = ready
        ? 'Observador F9 sem sinal de vida há mais de 15s (pode ter travado); o atalho global continua como reserva.'
        : 'Observador F9 não ficou pronto (sem LUME_F9_READY): PowerShell lento, barrado pelo antivírus ou stdout bufferizado. O atalho global continua como reserva.';
      return { silent: true, watcherError };
    },
    reset() {
      attempts = 0;
      startedAt = null;
      ready = false;
      lastLineAt = null;
      watcherError = '';
    },
  };
}

const clampInt = (value, fallback, min, max) => {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

// Script PowerShell do observador. Detalhes que importam:
// - GetAsyncKeyState: bit alto (0x8000) = tecla fisicamente apertada.
// - Só a borda de descida emite DOWN (segurar não repete), com debounce
//   mínimo entre emissões; a subida emite UP (gate usa p/ aperto rápido).
// - O estado inicial é lido antes do loop: F9 já segurado quando a
//   sessão começa não gera aperto fantasma.
// - Se o processo pai (launcher) sumir, o observador sai sozinho em
//   ~1s — nunca fica um PowerShell órfão vigiando a tecla.
// - READY só sai depois do Add-Type compilar; ALIVE a cada ~5s prova
//   que o loop e o stdout estão vivos.
// - stdout com AutoFlush + Flush explícito: linha de tecla não pode
//   ficar presa em buffer do PowerShell/.NET.
// - Erro transitório no loop emite LUME_F9_ERROR e continua; só
//   Add-Type barrado encerra (com a linha de erro antes de sair).
function buildF9WatcherScript({ parentPid = 0, pollMs = 30, debounceMs = 300, vk = F9_VK, heartbeatMs = 5000 } = {}) {
  const pid = clampInt(parentPid, 0, 0, 2147483647);
  const poll = clampInt(pollMs, 30, 10, 250);
  const debounce = clampInt(debounceMs, 300, 0, 5000);
  const key = clampInt(vk, F9_VK, 1, 254);
  const heartbeat = clampInt(heartbeatMs, 5000, 1000, 60000);
  const parentCheckTicks = Math.max(1, Math.round(1000 / poll));
  const heartbeatTicks = Math.max(1, Math.round(heartbeat / poll));
  return [
    "$ErrorActionPreference = 'Continue'",
    'try {',
    '  $writer = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput())',
    '  $writer.AutoFlush = $true',
    '  [Console]::SetOut($writer)',
    '} catch { }',
    'function Write-LumeLine([string]$line) {',
    '  try { [Console]::Out.WriteLine($line); [Console]::Out.Flush() } catch { }',
    '}',
    'try {',
    "  Add-Type -TypeDefinition @'",
    'using System.Runtime.InteropServices;',
    'public static class LumeF9Key {',
    '  [DllImport("user32.dll")]',
    '  public static extern short GetAsyncKeyState(int vKey);',
    '}',
    "'@",
    '} catch {',
    "  Write-LumeLine ('LUME_F9_ERROR Add-Type falhou: ' + $_.Exception.Message)",
    '  exit 1',
    '}',
    `$parentPid = ${pid}`,
    `$pollMs = ${poll}`,
    `$debounceMs = ${debounce}`,
    `function Test-F9Down { $state = [LumeF9Key]::GetAsyncKeyState(${key}); return (([int]$state -band 32768) -ne 0) }`,
    '$prevDown = Test-F9Down',
    '$lastEmit = [DateTime]::MinValue',
    '$ticks = 0',
    '$heartTicks = 0',
    `Write-LumeLine '${LINE_READY}'`,
    'while ($true) {',
    '  try {',
    '    $down = Test-F9Down',
    '    if ($down -and -not $prevDown) {',
    '      $now = [DateTime]::UtcNow',
    '      if (($now - $lastEmit).TotalMilliseconds -ge $debounceMs) {',
    '        $lastEmit = $now',
    `        Write-LumeLine '${LINE_DOWN}'`,
    '      }',
    '    } elseif (-not $down -and $prevDown) {',
    `      Write-LumeLine '${LINE_UP}'`,
    '    }',
    '    $prevDown = $down',
    '  } catch {',
    "    Write-LumeLine ('LUME_F9_ERROR ' + $_.Exception.Message)",
    '    Start-Sleep -Milliseconds 250',
    '  }',
    '  $ticks += 1',
    '  $heartTicks += 1',
    `  if ($heartTicks -ge ${heartbeatTicks}) { $heartTicks = 0; Write-LumeLine '${LINE_ALIVE}' }`,
    `  if ($ticks -ge ${parentCheckTicks}) {`,
    '    $ticks = 0',
    '    if ($parentPid -gt 0 -and -not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }',
    '  }',
    '  Start-Sleep -Milliseconds $pollMs',
    '}',
    '',
  ].join('\r\n');
}

// -EncodedCommand (Base64 de UTF-16LE, formato que o PowerShell espera)
// evita qualquer briga de aspas/quebras de linha na linha de comando do
// Windows — o script tem here-string, aspas e CRLF.
function encodePowerShellCommand(script) {
  return Buffer.from(String(script || ''), 'utf16le').toString('base64');
}

// Comando pronto p/ spawn (sem shell): powershell.exe do Windows
// (5.1, sempre presente no Windows 11), sem perfil e sem janela.
// -ExecutionPolicy Bypass vale só p/ este processo (não muda a máquina)
// e evita política restritiva barrar o observador.
function buildF9WatcherCommand(options = {}) {
  const script = buildF9WatcherScript(options);
  return {
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-WindowStyle', 'Hidden', '-EncodedCommand', encodePowerShellCommand(script)],
    script,
  };
}

module.exports = {
  F9_VK,
  LINE_READY,
  LINE_DOWN,
  LINE_UP,
  LINE_ALIVE,
  LINE_ERROR,
  parseF9WatcherLine,
  createF9LineBuffer,
  createF9ToggleGate,
  canOpenOverlay,
  shouldRunF9Watcher,
  shouldAutoShowOverlay,
  decideF9Toggle,
  classifyF9WatcherFailure,
  createF9WatcherSupervisor,
  buildF9WatcherScript,
  encodePowerShellCommand,
  buildF9WatcherCommand,
};
