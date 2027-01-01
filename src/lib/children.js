const { isFn, txt } = require('./text');
// Registro dos processos ajudantes que o launcher spawna (observador
// F9, PresentMon...). Fechar o app mata a ÁRVORE de cada um: processo
// filho preso segurando arquivo era a causa provável do instalador
// falhar e do app "não abrir mais" depois de fechado. Puro/testável:
// quem executa o taskkill é injetado pelo main.
function createChildRegistry({ isWin = false, execFileSync = null } = {}) {
  const children = new Set();
  function track(child) {
    if (!child || !isFn(child.once)) return child;
    children.add(child);
    const done = () => children.delete(child);
    for (const ev of ['exit', 'error']) child.once(ev, done);
    return child;
  }
  function killTree(child) {
    if (!child) return;
    const pid = child.pid;
    const alive = child.exitCode == null && child.signalCode == null;
    try { if (alive && !child.killed) child.kill(); } catch {}
    if (isWin && pid && alive && execFileSync) {
      // /T mata a árvore (PowerShell pode ter filho); síncrono e com
      // teto p/ garantir que morreu antes de o app sair.
      try {
        execFileSync('taskkill', ['/pid', txt(pid), '/T', '/F'],
          { windowsHide: true, timeout: 3000, stdio: 'ignore' });
      } catch { /* já morreu */ }
    }
    children.delete(child);
  }
  function killAll() {
    for (const child of [...children]) killTree(child);
    children.clear();
  }
  return { track, killTree, killAll, get size() { return children.size; } };
}
module.exports = { createChildRegistry };
