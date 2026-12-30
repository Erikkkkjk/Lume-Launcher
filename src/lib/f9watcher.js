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
// mas SÓ com sessão de jogo ativa.
//
// Este módulo não spawna nada: ele monta o script/comando, parseia as
// linhas do stdout e decide (gate de dedupe + trava de sessão). Quem
// spawna/mata o processo é o main.js, no começo/fim da sessão.

const F9_VK = 0x78; // VK_F9
const LINE_READY = 'LUME_F9_READY';
const LINE_DOWN = 'LUME_F9_DOWN';
const LINE_UP = 'LUME_F9_UP';

// Uma linha do stdout do observador -> evento, ou null para ruído
// (banner do PowerShell, linha vazia, aviso qualquer). Estrito de
// propósito: só as três linhas combinadas contam.
function parseF9WatcherLine(line) {
  const text = String(line == null ? '' : line).trim();
  if (text === LINE_READY) return { type: 'ready' };
  if (text === LINE_DOWN) return { type: 'down' };
  if (text === LINE_UP) return { type: 'up' };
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
// overlay UMA vez só. Regra: um aperto só é aceito se houve silêncio de
// pelo menos windowMs desde o último evento de F9 (aceito ou não).
// Isso também segura a repetição automática da tecla segurada (o
// globalShortcut pode disparar repetido com o F9 pressionado): enquanto
// chegam eventos, nenhum novo toggle passa; soltou e esperou a janela,
// o próximo aperto vale. Preço: dois apertos intencionais a menos de
// windowMs um do outro viram um só — aceitável p/ abrir/fechar overlay.
function createF9ToggleGate({ windowMs = 500 } = {}) {
  const window_ = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : 500;
  let lastEventAt = null;
  let lastAcceptedAt = null;
  let lastSource = '';
  return {
    windowMs: window_,
    get lastAcceptedAt() { return lastAcceptedAt; },
    get lastSource() { return lastSource; },
    tryAccept(source, now = Date.now()) {
      const at = Number.isFinite(now) ? now : Date.now();
      const quiet = lastEventAt === null || at - lastEventAt >= window_;
      lastEventAt = at; // evento rejeitado também renova o silêncio
      if (!quiet) return false;
      lastAcceptedAt = at;
      lastSource = String(source || '');
      return true;
    },
    reset() {
      lastEventAt = null;
      lastAcceptedAt = null;
      lastSource = '';
    },
  };
}

// Overlay só existe durante sessão de jogo ativa: sem sessão (launcher
// aberto sem jogo) ou com a sessão encerrando, F9 não abre nada.
function canOpenOverlay(session) {
  return Boolean(session && !session.finishing && session.gameId);
}

// Decisão completa de um aperto de F9, na ordem certa: primeiro a trava
// de sessão (aperto sem sessão NÃO consome o gate, então não bloqueia o
// primeiro aperto de verdade quando o jogo abrir), depois o dedupe.
function decideF9Toggle({ session, source, now = Date.now(), gate } = {}) {
  if (!canOpenOverlay(session)) return { toggle: false, reason: 'no-session' };
  if (gate && !gate.tryAccept(source, now)) return { toggle: false, reason: 'debounced' };
  return { toggle: true, reason: 'ok' };
}

const clampInt = (value, fallback, min, max) => {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

// Script PowerShell do observador. Detalhes que importam:
// - GetAsyncKeyState: bit alto (0x8000) = tecla fisicamente apertada.
// - Só a borda de descida emite DOWN (segurar não repete), com debounce
//   mínimo entre emissões; a subida emite UP (diagnóstico).
// - O estado inicial é lido antes do loop: F9 já segurado quando a
//   sessão começa não gera aperto fantasma.
// - Se o processo pai (launcher) sumir, o observador sai sozinho em
//   ~1s — nunca fica um PowerShell órfão vigiando a tecla.
// - READY só sai depois do Add-Type compilar: é o sinal de que o
//   caminho alternativo está de pé (antes disso vale o globalShortcut).
function buildF9WatcherScript({ parentPid = 0, pollMs = 30, debounceMs = 300, vk = F9_VK } = {}) {
  const pid = clampInt(parentPid, 0, 0, 2147483647);
  const poll = clampInt(pollMs, 30, 10, 250);
  const debounce = clampInt(debounceMs, 300, 0, 5000);
  const key = clampInt(vk, F9_VK, 1, 254);
  const parentCheckTicks = Math.max(1, Math.round(1000 / poll));
  return [
    "$ErrorActionPreference = 'Stop'",
    'try {',
    "  Add-Type -TypeDefinition @'",
    'using System.Runtime.InteropServices;',
    'public static class LumeF9Key {',
    '  [DllImport("user32.dll")]',
    '  public static extern short GetAsyncKeyState(int vKey);',
    '}',
    "'@",
    '} catch {',
    "  [Console]::Error.WriteLine('LUME_F9_ERROR ' + $_.Exception.Message)",
    '  exit 1',
    '}',
    `$parentPid = ${pid}`,
    `$pollMs = ${poll}`,
    `$debounceMs = ${debounce}`,
    `function Test-F9Down { $state = [LumeF9Key]::GetAsyncKeyState(${key}); return (([int]$state -band 32768) -ne 0) }`,
    '$prevDown = Test-F9Down',
    '$lastEmit = [DateTime]::MinValue',
    '$ticks = 0',
    `[Console]::Out.WriteLine('${LINE_READY}')`,
    '[Console]::Out.Flush()',
    'while ($true) {',
    '  $down = Test-F9Down',
    '  if ($down -and -not $prevDown) {',
    '    $now = [DateTime]::UtcNow',
    '    if (($now - $lastEmit).TotalMilliseconds -ge $debounceMs) {',
    '      $lastEmit = $now',
    `      [Console]::Out.WriteLine('${LINE_DOWN}')`,
    '      [Console]::Out.Flush()',
    '    }',
    '  } elseif (-not $down -and $prevDown) {',
    `    [Console]::Out.WriteLine('${LINE_UP}')`,
    '    [Console]::Out.Flush()',
    '  }',
    '  $prevDown = $down',
    '  $ticks += 1',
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
function buildF9WatcherCommand(options = {}) {
  const script = buildF9WatcherScript(options);
  return {
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShellCommand(script)],
    script,
  };
}

module.exports = {
  F9_VK,
  LINE_READY,
  LINE_DOWN,
  LINE_UP,
  parseF9WatcherLine,
  createF9LineBuffer,
  createF9ToggleGate,
  canOpenOverlay,
  decideF9Toggle,
  buildF9WatcherScript,
  encodePowerShellCommand,
  buildF9WatcherCommand,
};
