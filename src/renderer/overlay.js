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
  if (d.fps > 0) return 'live';
  if (!d.gameName) return 'idle';
  return d.state === 'unavailable' || reasonOf(d) ? 'unavailable' : 'waiting';
}
const BADGE = {
  live: 'Medindo FPS',
  waiting: 'Aguardando o jogo',
  unavailable: 'Medição indisponível',
  idle: 'Sem sessão',
};
function fmtElapsed(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p = n => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}
function render(d) {
  last = d;
  sessionBase = d.startedAt || null;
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
  if (a?.unlocked) return `${a.unlocked} desbloqueadas`;
  return '';
}
// Motivo curto: primeira frase, com teto — o texto completo fica no
// resumo da sessão no launcher.
function shortReason(text) {
  const first = text.split(/(?<=[.!?])\s+/)[0].trim();
  return first.length > 120 ? `${first.slice(0, 117).trimEnd()}…` : first;
}
const STARTING = /iniciando medi|jogo detectado/i;
function paint() {
  const d = last, state = stateOf(d), reason = reasonOf(d);
  // Número cru (appid) nunca é nome de jogo.
  $('d').textContent = d.gameName && !/^\d{3,}$/.test(d.gameName.trim())
    ? d.gameName : (d.gameName ? 'Jogo em sessão' : 'Lume Launcher');
  const live = state === 'live';
  $('s').innerHTML = live ? `${Math.round(d.fps)} <small>FPS</small>` : '— <small>FPS</small>';
  $('s').classList.toggle('dI', !live);
  const badge = $('w');
  badge.className = state === 'idle' ? '' : ({ live: 'aA', waiting: 'ar', unavailable: 'X' })[state];
  const starting = STARTING.test(d.status || '');
  $('cM').textContent = state === 'waiting' && starting
    ? 'Iniciando medição' : BADGE[state];
  $('ad').textContent = [
    sessionBase != null && state !== 'idle' &&
      `sessão ${fmtElapsed((Date.now() - sessionBase) / 1000)}`,
    live && d.frameMs > 0 && `${d.frameMs} ms/quadro`,
    state !== 'idle' && achievementsText(d),
    !d.detailed && 'F9 fecha',
  ].filter(Boolean).join(' · ');
  paintMetrics(d);
  // Motivo exato do backend ganha do texto genérico; sem motivo, usa o
  // status do backend; sem nenhum dos dois, texto do estado.
  const statusEl = $('C');
  if (state === 'unavailable' && reason) {
    statusEl.textContent = shortReason(reason);
    statusEl.className = 'P';
  } else if (state === 'waiting' && !starting) {
    // Não repete o selo: explica o que falta acontecer.
    statusEl.className = '';
    statusEl.textContent = 'FPS ao detectar o jogo.';
  } else {
    statusEl.className = '';
    statusEl.textContent = d.status ||
      (state === 'waiting' ? 'Aguardando o jogo…'
        : state === 'unavailable' ? 'Medição indisponível.'
        : state === 'live' ? 'Medindo com PresentMon.'
        : 'Sem jogo em sessão.');
  }
}
// Modo detalhado (settings.overlayDetailed no main): overlayData
// .detailed=true e .metrics={cpuPercent,gpuPercent,ramUsedGb,
// ramTotalGb,vramUsedGb,vramTotalGb,cpuTempC,gpuTempC}; campo null
// vira "indisponível" discreto, nunca número inventado. Modo simples
// inalterado.
let lastMetricsHtml = '';
function metricsHtml(d) {
  if (!d.detailed) return '';
  const m = d.metrics || {};
  const pct = v => v == null ? null : Math.max(0, Math.min(100, Math.round(v)));
  const gb = v => String(Math.round(v * 10) / 10).replace('.', ',');
  const temp = v => v != null ? ` · ${Math.round(v)}°C` : '';
  const cpu = pct(m.cpuPercent), gpu = pct(m.gpuPercent);
  const memRow = (label, u, t) => [label,
    u != null && t ? `${gb(u)}/${gb(t)} GB` : null,
    u != null && t ? u / t * 100 : null];
  const rows = [
    ['CPU', cpu == null ? null : `${cpu}%${temp(m.cpuTempC)}`, cpu],
    ['GPU', gpu == null ? null : `${gpu}%${temp(m.gpuTempC)}`, gpu],
    memRow('RAM', m.ramUsedGb, m.ramTotalGb),
    memRow('VRAM', m.vramUsedGb, m.vramTotalGb),
  ];
  return rows.map(([label, value, percent]) => {
    const p = pct(percent);
    return `<div class=r><b>${label}</b><div class=bar>${p == null ? '' : `<i style="width:${p}%"></i>`}</div>${value
      ? `<span>${value}</span>` : '<span class=u>indisponível</span>'}</div>`;
  }).join('');
}
function paintMetrics(d) {
  const html = metricsHtml(d);
  document.body.classList.toggle('det', !!html);
  const el = $('m');
  el.hidden = !html;
  if (html !== lastMetricsHtml) { lastMetricsHtml = html; el.innerHTML = html; }
}
// Relógio da sessão anda localmente entre um dado e outro do backend.
setInterval(() => { if (sessionBase != null) paint(); }, 1000);
window.launcher.onOverlayData(render);
