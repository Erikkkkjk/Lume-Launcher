// Overlay de FPS (F9). Estados distintos, sem inventar número:
//  live        -> FPS ao vivo do backend
//  waiting     -> aguardando o processo do jogo / início da medição
//  unavailable -> medição indisponível, com o motivo exato do backend
//  idle        -> nenhum jogo em sessão
// Campos opcionais consumidos (além dos atuais gameName/fps/frameMs/
// startedAt/elapsedSeconds/status): fpsError|reason|fpsReason (motivo
// exato em pt-BR) e state|phase|fpsState ('waiting'|'unavailable'|
// 'measuring'|'live'|'idle'). Sem eles, infere pelo texto de status.
const $ = id => document.getElementById(id);
let last = {};
let sessionBase = null; // epoch ms do início da sessão (p/ relógio local)

const reasonOf = d => {
  const v = d.fpsError || d.reason || d.fpsReason || d.error;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
};
function stateOf(d) {
  const fps = Number(d.fps);
  if (Number.isFinite(fps) && fps > 0) return 'live';
  const raw = String(d.state || d.phase || d.fpsState || '').toLowerCase();
  if (/wait|aguard|starting|iniciando|searching|procurando/.test(raw)) return 'waiting';
  if (/unavail|indispon|error|erro|failed|falha/.test(raw)) return 'unavailable';
  if (/measur|medindo|live/.test(raw)) return 'waiting'; // medindo, sem quadro ainda
  if (/idle|none|sem/.test(raw)) return 'idle';
  if (reasonOf(d)) return 'unavailable';
  const st = String(d.status || '');
  if (/aguardando.*processo|iniciando medi|procurando.*processo|jogo detectado/i.test(st)) return 'waiting';
  if (/indisponível|não encontrado|encerrou sem|sem medição|não foi possível|precisa de permissão/i.test(st)) return 'unavailable';
  if (!d.gameName) return 'idle';
  return 'waiting';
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
  const t = typeof d.startedAt === 'number' ? d.startedAt
    : d.startedAt ? new Date(d.startedAt).getTime() : NaN;
  if (Number.isFinite(t) && t > 0) return t;
  if (Number.isFinite(Number(d.elapsedSeconds)) && d.elapsedSeconds != null) {
    return Date.now() - Number(d.elapsedSeconds) * 1000;
  }
  return null;
}
function render(d = {}) {
  last = d;
  sessionBase = baseOf(d);
  paint();
}
function paint() {
  const d = last, state = stateOf(d), reason = reasonOf(d);
  $('game').textContent = d.gameName || 'Lume Launcher';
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
  parts.push('F9 fecha');
  $('meta').textContent = parts.join(' · ');
  // Motivo exato do backend ganha do texto genérico; sem motivo, usa o
  // status do backend; sem nenhum dos dois, texto do estado.
  const statusEl = $('status');
  if (state === 'unavailable' && reason) {
    statusEl.textContent = reason;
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
if (typeof window.launcher?.onOverlayData === 'function') {
  window.launcher.onOverlayData(render);
}
