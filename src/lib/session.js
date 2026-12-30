// Detecção de processo e máquina de estados da sessão (puro, testável).
const path = require('path');
const HELPER = /(crash|report|helper|launcher|setup|unins|updater|easyanticheat|battleye|anticheat)/i;

const normPath = p => String(p || '').replace(/\//g, '\\').toLowerCase();
// O próprio launcher/overlay e o PresentMon NUNCA são o jogo (sessão não
// pode contar tempo/FPS do Lume nem do medidor).
function isOwnProcess(p) {
  const name = String((p && p.Name) || '').toLowerCase();
  const exePath = normPath(p && p.ExecutablePath);
  const hay = `${name} ${exePath}`;
  return /lume[ -]launcher/.test(hay)
    || /lume[ -]overlay/.test(hay)
    || /\bpresentmon(\.exe)?\b/.test(hay)
    || (name === 'electron.exe' && /lume/.test(exePath));
}
const visibleProcs = procs => (procs || []).filter(p => p && !isOwnProcess(p));
const dirPrefix = dir => (dir ? normPath(dir).replace(/\\+$/, '') + '\\' : '');

// procs: [{ProcessId, Name, ExecutablePath}] (CIM) ou tasklist (sem caminho).
function matchProcess(procs, { pid, executable, installLocation, processName } = {}) {
  const list = visibleProcs(procs);
  if (pid) {
    const byPid = list.find(p => Number(p.ProcessId) === Number(pid));
    if (byPid) return byPid;
  }
  const exe = normPath(executable);
  if (exe) {
    const exact = list.find(p => p.ExecutablePath && normPath(p.ExecutablePath) === exe);
    if (exact) return exact;
  }
  const prefix = dirPrefix(installLocation);
  if (prefix) {
    const inside = list.filter(p => p.ExecutablePath
      && normPath(p.ExecutablePath).startsWith(prefix));
    const main = inside.find(p => !HELPER.test(p.Name || ''));
    if (main) return main;
    // Só ajudantes na pasta: jogo ainda não subiu (ou já fechou).
    if (inside.length) return null;
  }
  const name = String(processName || (executable ? path.win32.basename(executable) : '')).toLowerCase();
  if (name) return list.find(p => String(p.Name || '').toLowerCase() === name) || null;
  return null;
}
// Algum processo (mesmo ajudante/anticheat) rodando dentro da pasta do jogo?
// Indica jogo ainda vivo/subindo mesmo quando o exe principal troca de nome
// ou some por um instante (ex.: launcher do jogo entrega p/ o exe real).
function anyProcessUnder(procs, installLocation) {
  const prefix = dirPrefix(installLocation);
  if (!prefix) return false;
  return visibleProcs(procs).some(p => p.ExecutablePath
    && normPath(p.ExecutablePath).startsWith(prefix));
}
// Reserva sem caminho: `tasklist /fo csv /nh`.
function parseTasklistCsv(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^"([^"]+)","(\d+)"/);
    if (m) out.push({ Name: m[1], ProcessId: Number(m[2]), ExecutablePath: '' });
  }
  return out;
}
// Estados: waiting (processo não apareceu), running, ended (sumiu de vez),
// notfound (nunca apareceu). Anti-flicker paciente: encerra após 3 ausências
// seguidas ou ausência contínua >= missMs (6s) — fecha rápido, mas um soluço
// na listagem de processos não mata a sessão. update(now, found, known):
// known=false significa "listagem falhou/vazia" e NÃO conta como ausência
// (nem p/ encerrar, nem p/ notfound); devolve o estado atual.
function createTracker({ startedAt, notFoundMs = 180000, missMs = 6000 } = {}) {
  let foundAt = null, missSince = null, misses = 0, done = false;
  return {
    get foundAt() { return foundAt; },
    update(now, found, known = true) {
      if (done) return 'ended';
      if (found) {
        if (!foundAt) foundAt = now;
        missSince = null; misses = 0;
        return 'running';
      }
      if (!known) return foundAt ? 'running' : 'waiting';
      if (!foundAt) {
        if (now - startedAt > notFoundMs) { done = true; return 'notfound'; }
        return 'waiting';
      }
      if (!missSince) missSince = now;
      misses += 1;
      if (misses >= 3 || now - missSince >= missMs) { done = true; return 'ended'; }
      return 'running';
    },
  };
}
module.exports = { matchProcess, anyProcessUnder, isOwnProcess, parseTasklistCsv, createTracker };
