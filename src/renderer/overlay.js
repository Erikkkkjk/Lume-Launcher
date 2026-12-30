const $ = id => document.getElementById(id);
function render(d) {
  $('game').textContent = d.gameName || 'Lume Launcher';
  $('fps').innerHTML = d.fps ? `${d.fps} <small>FPS</small>` : '— <small>FPS</small>';
  const elapsed = d.startedAt ? Math.floor((Date.now() - d.startedAt) / 1000) : null;
  const time = elapsed == null ? '' : ` · sessão ${String(Math.floor(elapsed/60)).padStart(2,'0')}:${String(elapsed%60).padStart(2,'0')}`;
  $('meta').textContent = (d.frameMs ? `${d.frameMs} ms por quadro` : 'Sem medição ainda') + time + ' · F9 fecha';
  $('status').textContent = d.status || '';
}
window.launcher.onOverlayData(render);
setInterval(() => { /* relógio da sessão é atualizado no próximo dado; mantém overlay leve */ }, 5000);
