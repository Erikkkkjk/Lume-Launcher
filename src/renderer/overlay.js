// Overlay de FPS (F9). Contrato do main (overlayData): gameName, fps,
// frameMs, status, state ('waiting'|'measuring'|'unavailable'),
// fpsError (motivo exato), startedAt/elapsedSeconds, achievements
// {unlocked,total}|null e sessionAchievements (lista da sessão).
// Sem FPS real, mostra o estado e o motivo — nunca número inventado.
const $ = id => document.getElementById(id);
let last = {};
let sessionBase = null; // epoch ms do início da sessão (p/ relógio local)

const reasonOf = d => (d.fpsError || '').trim() || null;
function stateOf(d) {
  const fps = Number(d.fps);
  if (Number.isFinite(fps) && fps > 0) return 'live';
  if (!d.gameName) return 'idle';
  return d.state === 'unavailable' || reasonOf(d) ? 'unavailable' : 'waiting';
}
const BADGE = {
  live: 'Medindo FPS',
  waiting: 'Aguardando o processo do jogo',
  unavailable: 'Medição indisponível',
  idle: 'Sem sessão',
};
function fmtElapsed(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
function baseOf(d) {
  if (Number.isFinite(d.startedAt) && d.startedAt > 0) return d.startedAt;
  if (d.elapsedSeconds != null) return Date.now() - Number(d.elapsedSeconds) * 1000;
  return null;
}
function render(d = {}) {
  last = d;
  sessionBase = baseOf(d);
  paint();
}
// Conquistas p/ a linha de meta: sessão primeiro, total como reserva.
// Sem dado real, nada aparece (sem número inventado).
function achievementsText(d) {
  if (Array.isArray(d.sessionAchievements)) {
    const n = d.sessionAchievements.length;
    return `${n} ${n === 1 ? 'conquista' : 'conquistas'} na sessão`;
  }
  const a = d.achievements;
  if (a?.total) return `conquistas ${a.unlocked}/${a.total}`;
  if (a?.unlocked) return `${a.unlocked} conquistas desbloqueadas`;
  return '';
}
// Motivo curto: primeira frase, com teto — o texto completo fica no
// resumo da sessão no launcher.
function shortReason(text) {
  const first = String(text).split(/(?<=[.!?])\s+/)[0].trim();
  return first.length > 120 ? `${first.slice(0, 117).trimEnd()}…` : first;
}
function paint() {
  const d = last, state = stateOf(d), reason = reasonOf(d);
  // Número cru (appid) nunca é nome de jogo.
  $('game').textContent = d.gameName && !/^\d{3,}$/.test(String(d.gameName).trim())
    ? d.gameName : (d.gameName ? 'Jogo em sessão' : 'Lume Launcher');
  const fps = Number(d.fps);
  const live = state === 'live' && Number.isFinite(fps) && fps > 0;
  $('fps').innerHTML = live ? `${Math.round(fps)} <small>FPS</small>` : '— <small>FPS</small>';
  $('fps').classList.toggle('dim', !live);
  const badge = $('badge');
  badge.className = state === 'idle' ? '' : state;
  $('badgeText').textContent = state === 'waiting' &&
    /iniciando medi|jogo detectado/i.test(String(d.status || ''))
    ? 'Iniciando a medição' : BADGE[state];
  const parts = [];
  if (sessionBase != null && state !== 'idle') {
    parts.push(`sessão ${fmtElapsed((Date.now() - sessionBase) / 1000)}`);
  }
  if (live && Number(d.frameMs) > 0) parts.push(`${d.frameMs} ms por quadro`);
  const ach = state !== 'idle' ? achievementsText(d) : '';
  if (ach) parts.push(ach);
  parts.push('F9 fecha');
  $('meta').textContent = parts.join(' · ');
  // Motivo exato do backend ganha do texto genérico; sem motivo, usa o
  // status do backend; sem nenhum dos dois, texto do estado.
  const statusEl = $('status');
  if (state === 'unavailable' && reason) {
    statusEl.textContent = shortReason(reason);
    statusEl.className = 'reason';
  } else if (state === 'waiting' && !/iniciando medi|jogo detectado/i.test(String(d.status || ''))) {
    // Não repete o selo: explica o que falta acontecer.
    statusEl.className = '';
    statusEl.textContent = 'O FPS aparece assim que o processo do jogo for detectado. Se ele já abriu, pode ter aberto por outra conta ou launcher.';
  } else {
    statusEl.className = '';
    statusEl.textContent = d.status ||
      (state === 'waiting' ? 'Aguardando o processo do jogo aparecer…'
        : state === 'unavailable' ? 'Medição indisponível nesta sessão. Veja o resumo no launcher.'
        : state === 'live' ? 'Medindo com PresentMon (ETW, sem injeção no jogo).'
        : 'Nenhum jogo em sessão. Abra um jogo pelo launcher.');
  }
}
// Relógio da sessão anda localmente entre um dado e outro do backend.
setInterval(() => { if (sessionBase != null) paint(); }, 1000);
window.launcher?.onOverlayData(render);
