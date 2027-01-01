const $ = id => document.getElementById(id);
let state = { games: [], accounts: {} };
let tab = 'recent'; // recent | library | favorite | achievements
let sourceFilter = 'all';  // all | steam | epic | manual | scan | outside
let installedOnly = false; // filtro "Instalado" da Biblioteca
let sortMode = 'name';     // name | recent | hours
try { sortMode = localStorage.getItem('lumeSort') || 'name'; } catch {}
if (!['name', 'recent', 'hours'].includes(sortMode)) sortMode = 'name';
let selectedId = null;
// Seleção INDEPENDENTE por aba: cada aba lembra a sua e trocar de aba
// não vaza o destaque de uma para outra. selectionExplicit = a seleção
// atual veio de ação do usuário nesta aba (não de fallback de lista
// vazia/filtrada); só seleção explícita sobrescreve a lembrada.
const selectionByTab = { recent: null, library: null, favorite: null, achievements: null };
let selectionExplicit = false;
let prevTab = null, prevSelectedId = null, lastMemberKey = '', lastDataKey = '';
let lastHeroKey = '', lastDetailKey = '';
// Página do jogo aberta (clique esquerdo/Enter): id do jogo ou null.
// Enquanto aberta, ela é a tela; Esc/Voltar retorna à aba de origem.
let gamePageId = null, lastGamePageKey = '', gamePageJustOpened = false;
let gamePageAchLoadingId = null, gamePageAchError = '';
let gameReqData = null, gameReqLoading = false, gameReqError = '';
let gameAchFilter = 'all';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Assinatura barata do que a tela mostra: state:updated com a mesma
// assinatura não re-renderiza nada (166+ jogos, hover intacto).
let lastStateSig = '';
function stateSignature(st) {
  try {
    return [st.games?.length, st.activeGameId || '', st.lastPlayedId || '',
      JSON.stringify(st.settings || {}), st.fpsPermission?.needed ? 1 : 0,
      st.fpsPermission?.message || '', JSON.stringify(st.accounts || {}),
      (st.gameFolders || []).join(','),
      (st.games || []).map(g => [g.id, displayName(g), g.namePending ? 1 : 0,
        g.favorite ? 1 : 0, g.installed === false ? 0 : 1, g.cover || '',
        g.playtimeSeconds || 0, g.accountPlaytimeMinutes ?? '',
        g.lastSession?.startedAt || '', g.lastSession?.endedAt || '',
        achData(g)?.unlocked ?? '', achData(g)?.total ?? '',
        achData(g)?.list?.length ?? '', achError(g) || ''].join(':')).join(','),
    ].join('|');
  } catch { return String(Date.now()); }
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Ícones desenhados (SVG inline, traço currentColor): a interface não
// usa emoji nenhum — só texto limpo e estes desenhos simples.
const ICON_PATHS = {
  play: '<path d="M8 5.2v13.6c0 .8.9 1.3 1.6.9l10.2-6.8c.6-.4.6-1.4 0-1.8L9.6 4.3C8.9 3.9 8 4.4 8 5.2Z" fill="currentColor" stroke="none"/>',
  download: '<path d="M12 3v11m0 0 4.5-4.5M12 14 7.5 9.5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  star: '<path d="m12 3.6 2.5 5.2 5.7.7-4.2 3.9 1.1 5.6L12 16.3 6.9 19l1.1-5.6L3.8 9.5l5.7-.7L12 3.6Z"/>',
  starFill: '<path d="m12 3.6 2.5 5.2 5.7.7-4.2 3.9 1.1 5.6L12 16.3 6.9 19l1.1-5.6L3.8 9.5l5.7-.7L12 3.6Z" fill="currentColor" stroke="none"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 5H4.5a2.5 2.5 0 0 0 2.6 4.9M17 5h2.5a2.5 2.5 0 0 1-2.6 4.9M12 14v3m-3.5 3h7M9.5 20l.7-3h3.6l.7 3"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2"/>',
  gamepad: '<rect x="2.5" y="7" width="19" height="10.5" rx="5.25"/><path d="M7.5 10.8v3.4M5.8 12.5h3.4"/><circle cx="15.8" cy="11" r=".9" fill="currentColor" stroke="none"/><circle cx="18.2" cy="13.6" r=".9" fill="currentColor" stroke="none"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m4 17 5-4.5 3.5 3L16 12l4 3.6"/>',
  trash: '<path d="M4 6.5h16M9.5 6.5v-2h5v2m-7.6 0 1 13h8.2l1-13M10 10.5v5.5m4-5.5v5.5"/>',
  back: '<path d="M19 12H5.5m5.7-6.5L4.8 12l6.4 6.5"/>',
  warn: '<path d="M12 4 2.8 20h18.4L12 4Zm0 6v4.5m0 2.8v.2"/>',
};
const ico = name => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
const SRC = { steam: 'Steam', epic: 'Epic', manual: 'Fora das lojas', scan: 'Fora das lojas' };
const sourceName = s => SRC[s] || s;
const isInstalled = g => g.installed !== false; // legado sem o campo = instalado
// Nome em exibição: com namePending o backend manda provisório legível
// (pasta/executável ou 'Buscando nome…'); número cru (appid) NUNCA vira nome.
const isRawNumericName = n => /^\d{3,}$/.test(String(n || '').trim());
function displayName(g) {
  const n = String(g?.name || '').trim();
  return n && !isRawNumericName(n) ? n : 'Buscando nome…';
}
const pendingHtml = g => g?.namePending
  ? '<span class="namePending">buscando nome</span>' : '';
const nameHtml = g => esc(displayName(g)) + pendingHtml(g);
// Conquistas no contrato do main: achievementsSummary {unlocked,total}
// (total null = desconhecido, nunca inventar denominador) e
// achievements {unlocked,total,list:[{name,description,achieved,
// unlockTime,icon,iconGray}],error}. Erro sem lista = sem dados; o
// motivo aparece via achError, não como "jogo sem conquistas".
function achData(g) {
  const a = g.achievements || {};
  const s = g.achievementsSummary;
  const list = Array.isArray(a.list) ? a.list : [];
  if (a.error && !list.length && !s) return null;
  let unlocked = s?.unlocked ?? a.unlocked ?? null;
  if (list.length) {
    unlocked = Math.max(unlocked || 0, list.filter(x => x.achieved).length);
  }
  let total = s?.total ?? a.total ?? null;
  const knownZero = total === 0 && !a.error && !list.length;
  if (!total) total = null;
  if (total && list.length > total) total = list.length;
  if (total && unlocked > total) unlocked = total;
  if (unlocked == null && !total && !list.length && !knownZero) return null;
  return { unlocked: Math.max(0, unlocked || 0), total, list, knownZero };
}
const achCountText = d => !d ? ''
  : d.total ? `${d.unlocked}/${d.total}`
  : `${d.unlocked} ${d.unlocked === 1 ? 'desbloqueada' : 'desbloqueadas'}`;
// Motivo exato (pt-BR) de conquistas indisponíveis vindo do main.
const achError = g => (g.achievementsError || '').trim() || null;
// DLC confirmado já sai da grade no main (groupDlcs) e vem agrupada em
// g.dlcs[] no jogo base; isDlc aqui é só a segunda trava da grade.
const isDlc = g => g.isDlc === true;
const dlcList = g => (g.dlcs || []).filter(d => d?.name).map(d => ({
  name: d.name, installed: d.installed,
  art: d.cover || d.icon || d.header || '',
}));
function fmtHours(sec) {
  if (!sec) return '0 h';
  const h = sec / 3600;
  return h < 1 ? `${Math.round(sec / 60)} min` : `${h.toFixed(h < 10 ? 1 : 0).replace('.', ',')} h`;
}
const fmtMinutes = min => !min ? null : fmtHours(min * 60);
function lastPlayedMs(g) {
  const s = g.lastSession?.startedAt ? new Date(g.lastSession.startedAt).getTime() : 0;
  const u = g.lastPlayedUnix ? g.lastPlayedUnix * 1000 : 0;
  return Math.max(s || 0, u || 0);
}
// Resumo da última sessão jogada PELO launcher. Contrato do main:
// game.lastSession = { startedAt, endedAt, durationSec, tips[],
//   fps: { avg, low1, frameMs, samples, stutterCount } | null,
//   fpsUnavailableReason, achievementsUnlocked: [{name,icon,unlockedAt}] }
// Sem sessão pelo launcher retorna null e a seção nem aparece; campo
// ausente não vira número inventado.
function sessionSummary(g) {
  const ls = g.lastSession;
  if (!ls || typeof ls !== 'object') return null;
  const pos = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const fps = ls.fps && pos(ls.fps.avg) ? {
    avg: Math.round(pos(ls.fps.avg)),
    low1: pos(ls.fps.low1) ? Math.round(pos(ls.fps.low1)) : null,
    frameMs: pos(ls.fps.frameMs), samples: pos(ls.fps.samples),
  } : null;
  const startedMs = ls.startedAt ? new Date(ls.startedAt).getTime() : NaN;
  const endedMs = ls.endedAt ? new Date(ls.endedAt).getTime() : NaN;
  let durationSec = pos(ls.durationSec);
  if (!durationSec && Number.isFinite(startedMs) && Number.isFinite(endedMs) && endedMs > startedMs) {
    durationSec = Math.round((endedMs - startedMs) / 1000);
  }
  return {
    fps,
    fpsReason: fps ? '' : String(ls.fpsUnavailableReason || '').trim(),
    durationSec,
    startedMs: Number.isFinite(startedMs) ? startedMs : null,
    achievementsUnlocked: Array.isArray(ls.achievementsUnlocked)
      ? ls.achievementsUnlocked : null,
    stutterCount: fps && Number.isFinite(Number(ls.fps.stutterCount))
      ? Number(ls.fps.stutterCount) : null,
    tips: Array.isArray(ls.tips) ? ls.tips.filter(Boolean) : [],
  };
}
function fmtDuration(sec) {
  if (!sec) return null;
  sec = Math.round(sec);
  if (sec < 60) return `${sec} s`;
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}
const fmtSessionWhen = ms => !ms ? '' : new Date(ms).toLocaleString('pt-BR',
  { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
// ---- Ponte com o backend: métodos nomeados do preload (window.launcher).
const callApi = (name, ...args) => window.launcher[name](...args);
async function adopt(res, okMsg) {
  if (res?.error) { toast(res.error); return false; }
  if (res?.games) state = res;
  else if (window.launcher?.getState) state = await window.launcher.getState();
  lastStateSig = stateSignature(state);
  render();
  if (okMsg) toast(okMsg);
  return true;
}
// ---- Toasts
let toastTimer = null;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.hidden = true, 380); }, 4200);
}
let achTimer = null;
function achievementToast(d = {}) {
  const t = $('achToast');
  t.innerHTML = `${d.icon ? `<img src="${esc(d.icon)}" alt="">` : `<span class="atTrophy">${ico('trophy')}</span>`}
    <div><div class="atLabel">Conquista desbloqueada</div>
    <div class="atName">${esc(d.achievementName || d.name || 'Nova conquista')}</div>
    ${d.gameName && !isRawNumericName(d.gameName) ? `<div class="atGame">${esc(d.gameName)}</div>` : ''}</div>`;
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(achTimer);
  achTimer = setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.hidden = true, 500); }, 6500);
}
function currentList() {
  if (tab === 'achievements') return { games: [], recentFallback: false };
  const q = $('search').value.trim().toLowerCase();
  // Busca acha o jogo base pelo nome de uma DLC dele também. DLC
  // confirmada nunca vira card: aparece nos detalhes do base (dlcList).
  const matches = g => !q ||
    `${g.name} ${displayName(g)}`.toLowerCase().includes(q) ||
    dlcList(g).some(d => d.name.toLowerCase().includes(q));
  let list = state.games.filter(g => !isDlc(g) && matches(g));
  let recentFallback = false;
  if (tab === 'favorite') list = list.filter(g => g.favorite);
  else if (tab === 'recent' && !q) {
    // Recentes: só jogados de verdade; sem nenhum, biblioteca com aviso.
    const played = list.filter(g => lastPlayedMs(g) > 0)
      .sort((a, b) => lastPlayedMs(b) - lastPlayedMs(a));
    if (played.length) list = played.slice(0, 12);
    else { list = list.slice(0, 12); recentFallback = true; }
  } else if (tab === 'recent') {
    list.sort((a, b) => lastPlayedMs(b) - lastPlayedMs(a));
  }
  if (sourceFilter === 'outside') {
    list = list.filter(g => g.source === 'manual' || g.source === 'scan');
  } else if (sourceFilter !== 'all') {
    list = list.filter(g => g.source === sourceFilter);
  }
  // Biblioteca unificada: filtro "só instalados" + ordenação da referência.
  if (tab === 'library' || tab === 'favorite') {
    if (installedOnly) list = list.filter(isInstalled);
    const byName = (a, b) => displayName(a).localeCompare(displayName(b), 'pt-BR');
    const hours = g => (g.playtimeSeconds || 0) + (g.accountPlaytimeMinutes || 0) * 60;
    if (sortMode === 'recent') list.sort((a, b) => lastPlayedMs(b) - lastPlayedMs(a) || byName(a, b));
    else if (sortMode === 'hours') list.sort((a, b) => hours(b) - hours(a) || byName(a, b));
    else list.sort(byName);
  }
  return { games: list, recentFallback };
}
function selected() {
  const { games } = currentList();
  return games.find(g => g.id === selectedId) || games[0] || null;
}
// Arte com cadeia de fallback: capa -> header -> capsule -> placeholder.
function artUrls(g, kind) {
  // Cadeia completa de candidatas da Steam (inclui URL com hash da loja,
  // caso do Zenless Zone Zero); campos únicos são a reserva.
  const chain = Array.isArray(g.coverCandidates) ? g.coverCandidates : [];
  const heroChain = Array.isArray(g.heroCandidates) ? g.heroCandidates : [];
  const all = kind === 'hero'
    ? [...heroChain, g.hero, g.header, g.capsule, g.cover]
    : kind === 'tile'
      ? [...chain, g.cover, g.capsule, g.header, g.hero]
      : [...chain, g.cover, g.header, g.capsule, g.hero];
  return [...new Set(all.filter(Boolean))];
}
// Sem capa: placeholder composto — gradiente próprio do jogo (hash do
// nome), iniciais grandes ao fundo e o nome bem assentado embaixo.
function placeholderHtml(g) {
  const name = displayName(g);
  let hash = 0; for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) % 360;
  const initials = name.split(/[\s:–-]+/).filter(Boolean).slice(0, 2)
    .map(w => w[0].toUpperCase()).join('') || '?';
  return `<div class="placeholder" style="background:radial-gradient(circle at 28% 16%,hsl(${hash} 88% 64% / .55),transparent 62%),radial-gradient(circle at 88% 92%,hsl(${(hash + 70) % 360} 80% 55% / .35),transparent 55%),linear-gradient(165deg,hsl(${hash} 58% 32%),hsl(${(hash + 40) % 360} 62% 14%) 72%,#0d1026)"><span class="phInitials" aria-hidden="true">${esc(initials)}</span><span class="phName">${esc(name)}</span></div>`;
}
function artHtml(g, kind) {
  const urls = artUrls(g, kind);
  if (!urls.length) return placeholderHtml(g);
  return `<img src="${esc(urls[0])}" data-fallbacks="${esc(JSON.stringify(urls.slice(1)))}" data-name="${esc(displayName(g))}" alt="" loading="lazy" decoding="async">`;
}
document.addEventListener('error', e => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG') return;
  // Ícones/logo/DLC sem cadeia de fallback: some sem deixar imagem quebrada
  // (onerror inline seria bloqueado pelo CSP da página).
  if (img.dataset.removeOnError) { img.remove(); return; }
  if (img.dataset.fallbacks === undefined) return;
  let rest = [];
  try { rest = JSON.parse(img.dataset.fallbacks || '[]'); } catch {}
  if (rest.length) { img.dataset.fallbacks = JSON.stringify(rest.slice(1)); img.src = rest[0]; }
  else {
    const div = document.createElement('div');
    div.innerHTML = placeholderHtml({ name: img.dataset.name || 'Jogo' });
    img.replaceWith(div.firstElementChild);
  }
}, true);
// Fundo hero: dois layers, crossfade suave (sem deslize). Junto, o tom
// da janela acompanha o jogo em destaque (referência): amostra a arte
// em canvas com crossOrigin; se o CORS/taint impedir, cai num fallback
// determinístico por nome+fonte. A transição de cor é do CSS (@property).
let bgToken = 0, bgFront = null, bgUrl = '';
const bgLoaded = new Set();
const toneCache = new Map();
let toneForId = null;
function hashHue(str) {
  let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
function applyTone(pair) {
  const r = document.documentElement.style;
  r.setProperty('--tone', pair[0]); r.setProperty('--tone2', pair[1]);
}
function fallbackTonePair(g) {
  const h = hashHue(`${displayName(g)}|${g.source || ''}`);
  return [`hsl(${h} 52% 17%)`, `hsl(${(h + 36) % 360} 58% 8%)`];
}
function setTone(g) {
  if (!g) { toneForId = null; applyTone(['#141736', '#0a0c22']); return; }
  if (toneForId === g.id) return;
  toneForId = g.id;
  const cached = toneCache.get(g.id);
  if (cached) { applyTone(cached); return; }
  const fallback = fallbackTonePair(g);
  applyTone(fallback); // imediato; refina se a arte deixar amostrar
  const url = artUrls(g, 'hero')[0] || artUrls(g, 'cover')[0];
  if (!url) { toneCache.set(g.id, fallback); return; }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = 24; c.height = 14;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 24, 14);
      const d = ctx.getImageData(0, 0, 24, 14).data; // lança se tainted
      let r = 0, gg = 0, b = 0, w = 0;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]);
        const mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const weight = 0.25 + (mx ? (mx - mn) / mx : 0) * 1.8; // cor viva manda
        r += d[i] * weight; gg += d[i + 1] * weight; b += d[i + 2] * weight; w += weight;
      }
      r /= w; gg /= w; b /= w;
      const mx = Math.max(r, gg, b, 1), mn = Math.min(r, gg, b);
      if ((mx - mn) / mx < 0.12) { toneCache.set(g.id, fallback); return; } // arte cinza: fallback
      const k = Math.min(1, 96 / mx); // escurece p/ tom de fundo, mantendo o matiz
      const deep = [r * k, gg * k, b * k].map(Math.round);
      const pair = [`rgb(${deep.join(',')})`,
        `rgb(${deep.map(v => Math.round(v * 0.42)).join(',')})`];
      toneCache.set(g.id, pair);
      if (toneForId === g.id) applyTone(pair);
    } catch { toneCache.set(g.id, fallback); }
  };
  img.onerror = () => toneCache.set(g.id, fallback);
  img.src = url;
}
function setBackground(g, dir = 0) {
  setTone(g);
  const urls = g ? [...new Set([...(g.heroCandidates || []), g.hero, g.capsule, g.header, g.cover].filter(Boolean))] : [];
  if (!urls.length) {
    bgUrl = ''; bgToken++;
    document.querySelectorAll('.bgLayer').forEach(el => el.classList.remove('on'));
    return;
  }
  if (urls[0] === bgUrl) return;
  const token = ++bgToken;
  const swap = url => {
    if (token !== bgToken) return;
    bgUrl = url; bgLoaded.add(url);
    const next = bgFront === $('bgA') ? $('bgB') : $('bgA');
    next.style.backgroundImage = `url("${url}")`;
    next.classList.add('on'); // só crossfade: banner troca sem mover nada
    if (bgFront && bgFront !== next) bgFront.classList.remove('on');
    bgFront = next;
  };
  const tryNext = i => {
    if (token !== bgToken || i >= urls.length) return;
    if (bgLoaded.has(urls[i])) { swap(urls[i]); return; }
    const img = new Image();
    img.onload = () => swap(urls[i]);
    img.onerror = () => tryNext(i + 1);
    img.src = urls[i];
  };
  tryNext(0);
}
let lastFiltersKey = '';
function renderFilters() {
  const present = new Set(state.games.map(g => g.source));
  const key = [...present].sort().join(',') + '|' + sourceFilter;
  if (key === lastFiltersKey && $('filters').dataset.built) return;
  lastFiltersKey = key; $('filters').dataset.built = '1';
  const opts = [];
  if (present.has('steam')) opts.push(['steam', 'Steam']);
  if (present.has('epic')) opts.push(['epic', 'Epic']);
  if (present.has('manual') && present.has('scan')) opts.push(['outside', 'Fora das lojas']);
  else if (present.has('manual')) opts.push(['manual', 'Fora das lojas']);
  else if (present.has('scan')) opts.push(['scan', 'Fora das lojas']);
  if (sourceFilter !== 'all' && !opts.some(([v]) => v === sourceFilter)) sourceFilter = 'all';
  $('filters').style.display = opts.length > 1 ? '' : 'none';
  $('filters').innerHTML = opts.length > 1
    ? [`<button data-source="all" class="${sourceFilter === 'all' ? 'active' : ''}">Todas</button>`,
       ...opts.map(([v, label]) => `<button data-source="${v}" class="${sourceFilter === v ? 'active' : ''}">${label}</button>`)].join('')
    : '';
  $('filters').querySelectorAll('button').forEach(b => b.onclick = () => {
    sourceFilter = b.dataset.source; render();
  });
}
// Barra de progresso de conquistas: SÓ na página do jogo e no painel
// lateral dos Recentes (nunca em card/ícone). Total desconhecido (null)
// vira só "X desbloqueadas", sem barra nem denominador inventado.
function achBarHtml(g, label, showError = true) {
  const a = achData(g);
  if (a?.knownZero) return '';
  if (!a) {
    // Sem resumo mas com motivo do backend: diz que está indisponível
    // (motivo completo no title e na seção de conquistas), sem "—" mudo.
    const err = showError ? achError(g) : null;
    return err ? `<div class="achProg"><span class="achUnavailable" title="${esc(err)}">${ico('trophy')} Conquistas indisponíveis</span></div>` : '';
  }
  if (!a.total) {
    return `<div class="achProg"><span class="achCount">${ico('trophy')} ${achCountText(a)}</span></div>`;
  }
  const pct = Math.min(1, a.unlocked / a.total);
  return `<div class="achProg">${label ? `<span class="achProgIco">${ico('trophy')}</span>` : ''}
    <div class="achBar"><i style="width:${pct * 100}%"></i></div>
    <b>${a.unlocked}/${a.total}</b></div>`;
}
function primaryLabel(g) {
  if (state.activeGameId === g.id) return 'Sessão em andamento…';
  return isInstalled(g) ? `${ico('play')} Jogar` : `${ico('download')} Instalar`;
}
// Aviso discreto na Biblioteca enquanto uma conta sincroniza e os jogos
// dela ainda não chegaram (jogo da conta = não instalado ou com horas da conta).
function renderSyncNotice() {
  const el = $('syncNotice');
  if (!el) return;
  const acc = state.accounts || {};
  const pending = ['steam', 'epic'].some(p => acc[p]?.syncing &&
    !state.games.some(g => g.source === p &&
      (g.installed === false || g.accountPlaytimeMinutes != null)));
  el.hidden = !(tab === 'library' && pending);
}
function render(dir = 0) {
  renderFilters();
  renderSyncNotice();
  renderSettings();
  document.querySelectorAll('#tabs button').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === tab));
  const pageGame = gamePageId
    ? state.games.find(g => g.id === gamePageId) || null : null;
  if (gamePageId && !pageGame) gamePageId = null;
  document.body.dataset.tab = pageGame ? 'game' : tab;
  $('gamePage').hidden = !pageGame;
  if (pageGame) {
    setBackground(pageGame, dir);
    $('empty').hidden = true;
    $('homeView').hidden = true;
    $('gridView').hidden = true;
    $('achView').hidden = true;
    renderGamePage(pageGame);
    renderAccounts();
    renderGameFolders();
    prevSelectedId = selectedId;
    return;
  }
  // Seções sem grade de jogos da biblioteca: painel só nos Recentes,
  // grade só em Biblioteca/Favoritos.
  if (tab === 'achievements') {
    $('homeView').hidden = true;
    $('gridView').hidden = true;
    $('empty').hidden = true;
    $('achView').hidden = false;
    if (tab !== prevTab) {
      const view = $('achView');
      view.classList.remove('viewIn'); void view.offsetWidth; view.classList.add('viewIn');
      prevTab = tab;
    }
    renderAchievementsView();
    renderAccounts();
    renderGameFolders();
    return;
  }
  $('achView').hidden = true;
  const { games: list, recentFallback } = currentList();
  if (!list.some(g => g.id === selectedId)) {
    // Seleção desta aba fora da lista atual (troca de aba, busca/filtro
    // escondendo, jogo removido): volta p/ a lembrada desta aba se ela
    // estiver visível, senão o 1º da lista — sem apagar a lembrada.
    const remembered = selectionByTab[tab];
    selectedId = list.some(g => g.id === remembered) ? remembered : (list[0]?.id || null);
    selectionExplicit = selectedId === remembered;
    if (!remembered) selectionByTab[tab] = selectedId;
  } else if (!selectionExplicit && selectionByTab[tab] &&
             selectionByTab[tab] !== selectedId &&
             list.some(g => g.id === selectionByTab[tab])) {
    selectedId = selectionByTab[tab];
    selectionExplicit = true;
  } else if (selectionExplicit || !selectionByTab[tab]) {
    selectionByTab[tab] = selectedId;
  }
  const sel = list.find(g => g.id === selectedId) || null;
  setBackground(sel, dir);
  $('empty').hidden = state.games.length > 0;
  const isHome = tab === 'recent';
  $('homeView').hidden = !isHome;
  $('gridView').hidden = isHome;
  if (tab !== prevTab) { // anima a troca de tela só quando a aba muda
    const view = isHome ? $('homeView') : $('gridView');
    view.classList.remove('viewIn'); void view.offsetWidth; view.classList.add('viewIn');
    prevTab = tab;
  }
  const memberKey = `${tab}|${sourceFilter}|${installedOnly ? 1 : 0}|${sortMode}|${$('search').value}|${list.map(g => g.id).join(',')}`;
  // Cards/ícones não mostram conquistas: mudança só de conquistas não
  // reconstrói fileira/grade (painel e página têm suas próprias chaves).
  const dataKey = memberKey + '|' + list.map(g =>
    `${g.favorite ? 1 : 0}${isInstalled(g) ? 1 : 0}${g.namePending ? 1 : 0}:${displayName(g)}:${g.cover || ''}:${dlcList(g).length}`).join(',');
  const stagger = memberKey !== lastMemberKey;
  const rebuild = dataKey !== lastDataKey;
  const keepShown = rebuild && memberKey === lastMemberKey ? gridShown : 0;
  lastMemberKey = memberKey; lastDataKey = dataKey;
  if (isHome) renderHome(list, sel, recentFallback, rebuild, stagger);
  else renderGrid(list, sel, rebuild, stagger, keepShown);
  renderAccounts();
  renderGameFolders();
  prevSelectedId = selectedId;
}
// Atualiza seleção/vizinhos sem reconstruir o DOM (transição anima de fato).
// Nos Recentes o selecionado cresce de verdade (largura animada no CSS) e
// os vizinhos deslizam abrindo espaço; aqui compensamos o scrollLeft a
// cada frame p/ a borda esquerda do selecionado ficar ancorada onde
// estava (limitada à área visível do trilho) — ele não foge da tela nem
// empurra hero/painel, que têm alturas fixas.
let rowAnchorToken = 0, lastRowAnchorEl = null;
function paintSelection(container) {
  const els = [...container.children].filter(el => el.dataset?.id);
  const idx = els.findIndex(el => el.dataset.id === selectedId);
  const isRow = container.id === 'row';
  let anchorLeft = null;
  if (isRow && idx >= 0) {
    const rowRect = container.getBoundingClientRect();
    const min = rowRect.left + 40;
    // Espelha o clamp de --tile-sel no CSS (custom property não resolve
    // para px via getComputedStyle).
    const selW = Math.min(214, Math.max(107,
      Math.min(innerWidth * 0.11, innerHeight * 0.215)));
    const max = Math.max(min, rowRect.right - selW - 24);
    anchorLeft = Math.min(Math.max(els[idx].getBoundingClientRect().left, min), max);
  }
  els.forEach((el, i) => {
    const d = Math.abs(i - idx);
    el.classList.toggle('selected', d === 0);
    el.classList.toggle('near', d === 1);
    el.classList.toggle('near2', d === 2);
    el.setAttribute('aria-selected', d === 0);
  });
  if (!isRow || idx < 0 || anchorLeft == null) return;
  const el = els[idx];
  // Mesmo tile já ancorado (refresh de estado sem troca de seleção):
  // não puxa a fileira de volta se o usuário rolou p/ navegar.
  if (el === lastRowAnchorEl) return;
  lastRowAnchorEl = el;
  const token = ++rowAnchorToken;
  // scroll-behavior:smooth brigaria com os ajustes frame a frame.
  container.style.scrollBehavior = 'auto';
  const settle = () => {
    const delta = el.getBoundingClientRect().left - anchorLeft;
    if (Math.abs(delta) > 0.5) container.scrollLeft += delta;
  };
  if (reduced) { settle(); container.style.scrollBehavior = ''; return; }
  const t0 = performance.now();
  const step = now => {
    if (token !== rowAnchorToken || !el.isConnected) return;
    settle();
    if (now - t0 < 520) requestAnimationFrame(step);
    else container.style.scrollBehavior = '';
  };
  requestAnimationFrame(step);
}
const removable = g => g && (g.source === 'manual' || g.source === 'scan');
let hoverSelectPos = { x: -999, y: -999 };
// Delegação única p/ fileira e grade: hover só troca seleção/fundo
// (nada de reconstruir DOM), clique abre a página, botão direito menu.
function wireCardsOnce() {
  const cardOf = e => e.target.closest?.('[data-id]');
  const fresh = (e, el) => el && !el.contains(e.relatedTarget);
  $('row').addEventListener('mouseover', e => {
    const el = cardOf(e);
    if (!fresh(e, el)) return;
    // Vizinho deslizando p/ baixo do cursor PARADO não rouba a seleção:
    // só seleciona se o mouse se moveu de verdade desde o último hover.
    if (Math.hypot(e.clientX - hoverSelectPos.x, e.clientY - hoverSelectPos.y) < 6) return;
    hoverSelectPos = { x: e.clientX, y: e.clientY };
    select(el.dataset.id, false);
  });
  $('grid').addEventListener('mouseover', e => {
    const el = cardOf(e);
    if (!fresh(e, el)) return;
    const g = state.games.find(x => x.id === el.dataset.id);
    if (g) setBackground(g); // hover na grade: só fundo/tom, sem re-render
  });
  for (const c of [$('row'), $('grid')]) {
    c.addEventListener('click', e => {
      const el = cardOf(e);
      if (el) openGamePage(el.dataset.id);
    });
    c.addEventListener('contextmenu', e => {
      const el = cardOf(e);
      if (!el) return;
      e.preventDefault();
      select(el.dataset.id, false);
      openContextMenu(el.dataset.id, e.clientX, e.clientY);
    });
  }
}
function renderHome(list, sel, recentFallback, rebuild, stagger) {
  $('recentNotice').hidden = !(recentFallback && list.length);
  if (rebuild) {
    $('row').innerHTML = list.map((g, i) => `
      <article class="tile ${isInstalled(g) ? '' : 'notInstalled'}" data-id="${esc(g.id)}"
        role="option" aria-selected="false" title="${esc(displayName(g))}" style="--i:${Math.min(i, 14)}">
        ${artHtml(g, 'tile')}${g.favorite ? `<span class="fav" title="Favorito">${ico('starFill')}</span>` : ''}
        ${isInstalled(g) ? '' : '<span class="installBadge">Não instalado</span>'}
      </article>`).join('') || '<p class="notice">Nenhum jogo por aqui ainda.</p>';
  }
  paintSelection($('row'));
  const hero = $('heroInfo');
  if (!sel) { hero.innerHTML = ''; lastHeroKey = ''; renderDetail(null); return; }
  const heroKey = [sel.id, displayName(sel), sel.namePending ? 1 : 0, sel.logo || '', sel.favorite ? 1 : 0,
    isInstalled(sel) ? 1 : 0, sel.playtimeSeconds || 0, sel.accountPlaytimeMinutes ?? '',
    sel.sizeBytes || 0, JSON.stringify(sel.lastSession || null),
    dlcList(sel).length,
    state.activeGameId || ''].join('|');
  if (heroKey === lastHeroKey) { renderDetail(sel); return; }
  lastHeroKey = heroKey;
  const accHours = fmtMinutes(sel.accountPlaytimeMinutes);
  hero.innerHTML = `
    ${sel.logo ? `<img class="logoImg" src="${esc(sel.logo)}" alt="" data-remove-on-error="1">` : ''}
    <h2>${nameHtml(sel)}</h2>
    <p class="heroMeta">${sourceName(sel.source)}${isInstalled(sel) ? '' : ' · não instalado'}${sel.sizeBytes ? ` · ${(sel.sizeBytes / 1e9).toFixed(1).replace('.', ',')} GB` : ''}
      · ${fmtHours(sel.playtimeSeconds)} pelo launcher${accHours ? ` · ${accHours} na conta ${sourceName(sel.source)}` : ''}${sessionSummary(sel)?.fps ? ` · última sessão ${sessionSummary(sel).fps.avg} FPS` : ''}</p>
    <div class="heroActions">
      <button class="primary" id="heroPlayBtn">${primaryLabel(sel)}</button>
      <button id="heroFavBtn">${sel.favorite ? `${ico('starFill')} Favorito` : `${ico('star')} Favoritar`}</button>
    </div>`;
  if (sel.id !== prevSelectedId) { hero.classList.remove('swap'); void hero.offsetWidth; hero.classList.add('swap'); }
  $('heroPlayBtn').onclick = () => primaryAction(sel.id);
  $('heroFavBtn').onclick = () => toggleFav(sel.id);
  renderDetail(sel);
}
// Grade preguiçosa: 48 cards por vez via IntersectionObserver — 166+
// jogos não viram 166 imagens de uma vez. Capas loading=lazy/async.
const GRID_PAGE = 48;
let gridList = [], gridShown = 0, gridStagger = false;
function gridCardHtml(g, i) {
  return `
      <article class="gcard ${gridStagger ? 'enter' : ''} ${isInstalled(g) ? '' : 'notInstalled'}" data-id="${esc(g.id)}"
        role="option" aria-selected="false" title="${esc(displayName(g))}" style="--i:${Math.min(i % GRID_PAGE, 14)}">
        <div class="cover">${artHtml(g, 'cover')}${g.favorite ? `<span class="fav" title="Favorito">${ico('starFill')}</span>` : ''}
          ${isInstalled(g) ? '' : '<span class="installBadge">Não instalado</span>'}</div>
        <div class="meta"><div class="name">${nameHtml(g)}</div>
        <div class="sub">${sourceName(g.source)} · ${isInstalled(g) ? fmtHours(g.playtimeSeconds) : 'não instalado'}${fmtMinutes(g.accountPlaytimeMinutes) ? ` · ${fmtMinutes(g.accountPlaytimeMinutes)} na conta` : ''}${dlcList(g).length ? ` · +${dlcList(g).length} DLC${dlcList(g).length > 1 ? 's' : ''}` : ''}</div>
        </div>
      </article>`;
}
const gridObserver = new IntersectionObserver(entries => {
  if (entries.some(e => e.isIntersecting)) appendGridCards();
}, { root: $('grid'), rootMargin: '700px' });
function appendGridCards(count = GRID_PAGE) {
  const grid = $('grid');
  grid.querySelector('.gridSentinel')?.remove();
  const next = gridList.slice(gridShown, gridShown + count);
  if (next.length) {
    grid.insertAdjacentHTML('beforeend',
      next.map((g, j) => gridCardHtml(g, gridShown + j)).join(''));
  }
  gridShown += next.length;
  if (gridShown < gridList.length) {
    const sentinel = document.createElement('div');
    sentinel.className = 'gridSentinel';
    grid.appendChild(sentinel);
    gridObserver.observe(sentinel);
  }
  paintSelection(grid);
}
function renderGrid(list, sel, rebuild, stagger, keepShown = 0) {
  gridList = list;
  if (rebuild) {
    gridObserver.disconnect();
    gridStagger = stagger;
    $('grid').innerHTML = list.length ? ''
      : `<p class="notice">${tab === 'favorite' ? 'Nenhum favorito ainda — aperte F num jogo para favoritar.' : 'Nenhum jogo encontrado com esse filtro.'}</p>`;
    gridShown = 0;
    // Rebuild por mudança de dado (favorito/capa) mantém quantos cards
    // já estavam na tela p/ a rolagem não pular p/ o começo.
    appendGridCards(Math.max(GRID_PAGE, keepShown));
  } else {
    paintSelection($('grid'));
  }
  renderContinue();
  $('gridCount').textContent =
    `${tab === 'favorite' ? 'Favoritos' : 'Biblioteca'} · ${list.length} ${list.length === 1 ? 'jogo' : 'jogos'}`;
}
// "Continuar jogando": SÓ o último jogo jogado (state.lastPlayedId do
// backend; sem ele, deriva da sessão/LastPlayed mais recente). Sem
// nenhum jogo jogado, o card simplesmente não aparece.
function lastPlayedGame() {
  const byId = state.lastPlayedId &&
    state.games.find(g => g.id === state.lastPlayedId && !isDlc(g));
  if (byId) return byId;
  let best = null, bestMs = 0;
  for (const g of state.games) {
    if (isDlc(g)) continue;
    const ms = lastPlayedMs(g);
    if (ms > bestMs) { bestMs = ms; best = g; }
  }
  return best;
}
let lastContinueKey = '';
function renderContinue() {
  const el = $('continueCard');
  const g = tab === 'library' && !$('search').value.trim() ? lastPlayedGame() : null;
  if (!g) { el.hidden = true; lastContinueKey = ''; return; }
  const urls = artUrls(g, 'hero');
  const key = [g.id, displayName(g), g.namePending ? 1 : 0, isInstalled(g) ? 1 : 0,
    urls[0] || '', g.playtimeSeconds || 0, g.accountPlaytimeMinutes ?? '',
    lastPlayedMs(g), state.activeGameId || ''].join('|');
  el.hidden = false;
  if (key === lastContinueKey) return;
  lastContinueKey = key;
  const totalSec = (g.playtimeSeconds || 0) + (g.accountPlaytimeMinutes || 0) * 60;
  const when = fmtLastPlayed(g);
  el.innerHTML = `
    ${urls.length ? `<img class="ccBanner" src="${esc(urls[0])}" data-fallbacks="${esc(JSON.stringify(urls.slice(1)))}" data-name="${esc(displayName(g))}" alt="" decoding="async">` : ''}
    <div class="ccShade"></div>
    <div class="ccBody">
      <span class="ccLabel">Continuar jogando</span>
      <h2>${nameHtml(g)}</h2>
      <p class="ccMeta">${totalSec ? `${fmtHours(totalSec)} jogadas · ` : ''}${when ? `última vez em ${when} · ` : ''}${sourceName(g.source)}${isInstalled(g) ? '' : ' · não instalado'}</p>
      <div class="ccActions">
        <button class="primary" id="ccPlayBtn">${primaryLabel(g)}</button>
        <button id="ccDetailsBtn">Detalhes</button>
      </div>
    </div>`;
  $('ccPlayBtn').onclick = () => primaryAction(g.id);
  $('ccDetailsBtn').onclick = () => openGamePage(g.id);
  el.onmouseenter = () => setBackground(g);
}
// Seção Conquistas: resumo real por jogo (só quem tem dado de verdade);
// clique abre a página do jogo com os cards completos.
let lastAchViewKey = '';
function renderAchievementsView() {
  const rows = state.games.filter(g => !isDlc(g))
    .map(g => ({ g, d: achData(g) }))
    .filter(x => x.d && !x.d.knownZero && (x.d.total || x.d.unlocked));
  const key = rows.map(x => `${x.g.id}:${x.d.unlocked}/${x.d.total}:${displayName(x.g)}`).join(',');
  if (key === lastAchViewKey) return;
  lastAchViewKey = key;
  const totU = rows.reduce((sum, x) => sum + x.d.unlocked, 0);
  const totT = rows.reduce((sum, x) => sum + (x.d.total || 0), 0);
  $('achSummary').textContent = rows.length
    ? `${totU}${totT ? ` de ${totT}` : ''} conquistas desbloqueadas em ${rows.length} ${rows.length === 1 ? 'jogo' : 'jogos'}. Clique num jogo para ver todas, feitas e não feitas.`
    : 'Ainda sem conquistas para mostrar. Jogue pelo launcher ou atualize as conquistas na página de um jogo.';
  rows.sort((a, b) =>
    (b.d.total ? b.d.unlocked / b.d.total : 0) - (a.d.total ? a.d.unlocked / a.d.total : 0) ||
    b.d.unlocked - a.d.unlocked);
  $('achList').innerHTML = rows.map(({ g, d }) => `
    <button class="achGameRow" data-ach-game="${esc(g.id)}">
      <span class="cover">${artHtml(g, 'cover')}</span>
      <span class="info"><b>${nameHtml(g)}</b>
      ${achBarHtml(g, true, false) || `<span class="achCount">${ico('trophy')} ${achCountText(d)}</span>`}</span>
    </button>`).join('');
  $('achList').querySelectorAll('[data-ach-game]').forEach(b =>
    b.onclick = () => openGamePage(b.dataset.achGame));
}
// Configurações de comportamento (item 10): lê de state.settings com os
// padrões combinados e salva via launcher.saveSettings existente.
const SETTING_FIELDS = [
  ['setMinimizeOnLaunch', 'minimizeOnLaunch', true],
  ['setCloseToTray', 'closeToTray', false],
  ['setOpenAtLogin', 'openAtLogin', false],
];
let lastSettingsKey = '';
function renderSettings(force = false) {
  const st = state.settings || {};
  const key = SETTING_FIELDS.map(([, k, d]) => st[k] ?? d).join('|');
  if (!force && key === lastSettingsKey) return;
  lastSettingsKey = key;
  for (const [id, k, d] of SETTING_FIELDS) {
    const el = $(id);
    if (el) el.checked = st[k] ?? d;
  }
}
async function saveSetting(key, value) {
  const next = { ...(state.settings || {}), [key]: value };
  try {
    const res = await callApi('saveSettings', next);
    if (res?.error) throw new Error(res.error);
    if (res?.games) state = res;
    else if (window.launcher?.getState) state = await window.launcher.getState();
    // Se o estado devolvido ainda não ecoa a chave, mantém o valor local
    // p/ o interruptor não brigar com o usuário.
    if (state.settings?.[key] === undefined) {
      state.settings = { ...(state.settings || {}), [key]: value };
    }
    lastStateSig = stateSignature(state);
    lastSettingsKey = ''; renderSettings();
    toast('Configuração salva.');
  } catch (e) {
    toast(e.message || 'Não foi possível salvar a configuração.');
    lastSettingsKey = ''; renderSettings(true); // volta ao valor real
  }
}
// Permissão de FPS (item 5): mensagem + botão de elevação na página do
// jogo e no painel dos Recentes, só quando o backend pede.
function fpsPermHtml() {
  const perm = state.fpsPermission;
  if (!perm?.needed) return '';
  const msg = typeof perm.message === 'string' && perm.message.trim()
    ? perm.message.trim()
    : 'A medição de FPS precisa de permissão de administrador para ler os quadros do jogo. Sem ela, o tempo de sessão e as conquistas continuam contando.';
  return `<section class="fpsPermBox"><h3>${ico('warn')} Permissão para medir FPS</h3>
    <p>${esc(msg)}</p>
    <button class="primary" data-fps-elevate>Permitir medição de FPS</button></section>`;
}
async function requestFpsElevation(btn) {
  btn.disabled = true; btn.textContent = 'Pedindo permissão…';
  try {
    const res = await callApi('requestFpsElevation');
    if (res?.error) throw new Error(res.error);
    await adopt(res, 'Permissão concedida. O FPS passa a ser medido nas sessões.');
  } catch (e) {
    toast(e.message || 'Não foi possível pedir a permissão agora.');
    if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Permitir medição de FPS'; }
  }
}
async function toggleFav(id) { await adopt(await callApi('toggleFavorite', id)); }
async function setCover(id) {
  const res = await callApi('setCover', id);
  if (res?.canceled) return;
  await adopt(res, 'Capa atualizada.');
}
function removeGame(g) {
  // Confirmação abre por cima (inclusive da página do jogo); se remover,
  // o jogo some do estado e a página fecha sozinha no próximo render.
  closeContextMenu();
  openConfirm({
    title: `Remover “${displayName(g)}”?`,
    text: 'Ele sai da biblioteca do launcher e não volta na próxima atualização. Isso não desinstala o jogo do PC.',
    okLabel: 'Remover', danger: true, game: g,
    onOk: async () => {
      const res = await callApi('removeGame', g.id);
      selectedId = null; selectionExplicit = false; lastDataKey = '';
      for (const t of Object.keys(selectionByTab)) {
        if (selectionByTab[t] === g.id) selectionByTab[t] = null;
      }
      await adopt(res, 'Jogo removido do launcher.');
    },
  });
}
function select(id, scroll) {
  if (selectedId === id && !scroll) {
    selectionExplicit = true; selectionByTab[tab] = id; return;
  }
  const { games: list } = currentList();
  const dir = Math.sign(list.findIndex(g => g.id === id) - list.findIndex(g => g.id === selectedId));
  selectedId = id; selectionExplicit = true; selectionByTab[tab] = id;
  render(dir);
  if (scroll && tab !== 'recent') {
    // Nos Recentes quem traz o selecionado p/ a área visível é a âncora
    // de paintSelection (scrollIntoView brigaria com a animação).
    const el = document.querySelector(`[data-id="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', inline: 'nearest', block: 'nearest' });
  }
}
// Troca de aba: guarda a seleção da aba atual e restaura a da nova —
// o destaque de uma aba nunca aparece na outra.
function switchTab(next) {
  if (next === tab) { if (gamePageId) closeGamePage(); return; }
  if (gamePageId) leaveGamePage(); // trocar de aba sai da página do jogo
  if (selectionExplicit) selectionByTab[tab] = selectedId;
  tab = next;
  selectedId = selectionByTab[tab];
  selectionExplicit = !!selectedId;
  hoverSelectPos = { x: -999, y: -999 };
  render();
}
// "Resumo da última sessão": só existe se o jogo já foi jogado pelo
// launcher (sessionSummary != null). Mostra o que houver de real — FPS
// média, 1% low, ms por quadro, tempo da sessão e as conquistas
// desbloqueadas naquela sessão — sem preencher lacuna com invenção.
function sessionSummaryHtml(g) {
  const s = sessionSummary(g);
  if (!s) return '';
  const stats = [];
  if (s.fps) {
    stats.push(`<div class="stat"><b>${s.fps.avg}</b><span>FPS média</span></div>`);
    if (s.fps.low1) stats.push(`<div class="stat"><b>${s.fps.low1}</b><span>1% low</span></div>`);
    if (s.fps.frameMs) stats.push(`<div class="stat"><b>${s.fps.frameMs.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ms</b><span>por quadro</span></div>`);
  }
  if (fmtDuration(s.durationSec)) {
    stats.push(`<div class="stat"><b>${fmtDuration(s.durationSec)}</b><span>tempo da sessão</span></div>`);
  }
  const meta = [];
  if (s.startedMs) meta.push(fmtSessionWhen(s.startedMs));
  if (s.fps?.samples) meta.push(`${Math.round(s.fps.samples).toLocaleString('pt-BR')} quadros medidos`);
  if (s.stutterCount != null) meta.push(`${s.stutterCount} ${s.stutterCount === 1 ? 'travadinha detectada' : 'travadinhas detectadas'}`);
  // Conquistas da sessão: lista real quando houve; texto curto quando o
  // jogo tem conquistas e nenhuma caiu; silêncio quando o jogo não tem
  // conquistas (ou não se sabe) — nunca seção vazia.
  let achPart = '';
  if (Array.isArray(s.achievementsUnlocked)) {
    if (s.achievementsUnlocked.length) {
      achPart = `<p class="sessionAchTitle">Conquistas desbloqueadas nesta sessão</p>
        <div>${s.achievementsUnlocked.map(x => `
          <div class="ach unlocked">
            ${x.icon ? `<img src="${esc(x.icon)}" alt="" loading="lazy" data-remove-on-error="1">`
              : `<span class="achIcoFallback" aria-hidden="true">${ico('trophy')}</span>`}
            <div><b>${esc(x.name || 'Conquista')}</b>
            ${x.unlockedAt ? `<p class="achWhen">${fmtUnlockTime(x.unlockedAt)}</p>` : ''}</div>
          </div>`).join('')}</div>`;
    } else {
      const d = achData(g);
      if (d && !d.knownZero && (d.total > 0 || d.list.length)) {
        achPart = '<p class="muted small">Nenhuma conquista desbloqueada nesta sessão.</p>';
      }
    }
  }
  return `${stats.length ? `<div class="stats sessionStats">${stats.join('')}</div>` : ''}
    ${!s.fps ? `<p><strong>Medição de FPS indisponível</strong> nesta sessão.</p>
      ${s.fpsReason ? `<p class="muted">${esc(s.fpsReason)}</p>` : ''}` : ''}
    ${meta.length ? `<p class="muted small">${meta.join(' · ')}</p>` : ''}
    ${achPart}
    ${s.tips.length ? `<ul class="sessionTips">${s.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}`;
}
// Stat "última sessão" das fileiras de stats: FPS média quando medida,
// senão o tempo da sessão; sem sessão pelo launcher, nem o stat aparece.
function lastSessionStatHtml(g) {
  const s = sessionSummary(g);
  if (!s) return '';
  if (s.fps) return `<div class="stat"><b>${s.fps.avg} FPS</b><span>última sessão</span></div>`;
  if (fmtDuration(s.durationSec)) {
    return `<div class="stat"><b>${fmtDuration(s.durationSec)}</b><span>última sessão</span></div>`;
  }
  return '';
}
// Seção completa (painel dos Recentes e página do jogo); vazia quando o
// jogo nunca foi jogado pelo launcher.
function sessionSectionHtml(g) {
  if (!sessionSummary(g)) return '';
  return `<section class="box sessionBox"><h3>Resumo da última sessão</h3>${sessionSummaryHtml(g)}</section>`;
}
async function fetchAchievements(id, btn) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Buscando conquistas…'; }
  const ok = await adopt(await callApi('fetchAchievements', id),
    'Conquistas atualizadas.');
  if (!ok && btn?.isConnected) { btn.disabled = false; btn.textContent = label; }
  if (ok && gamePageId === id) { lastGamePageKey = ''; render(); }
}
async function fetchGameReqs(id) {
  gameReqLoading = true; gameReqError = ''; gameReqData = null; lastGamePageKey = '';
  if (gamePageId === id) render();
  try { const r = await callApi('fetchRequirements', id); if (gamePageId === id) { if (r?.error) gameReqError = r.error; else gameReqData = r; } }
  catch (e) { if (gamePageId === id) gameReqError = e.message || 'Não foi possível buscar os requisitos.'; }
  finally { gameReqLoading = false; if (gamePageId === id) { lastGamePageKey = ''; render(); } }
}
function requirementsHtml(g) {
  if (gameReqLoading) return '<section class="box"><h3>Requisitos mínimos</h3><p class="muted">Buscando requisitos…</p></section>';
  const r = gameReqData;
  if (!r || !r.available) return '<section class="box"><h3>Requisitos mínimos</h3><p class="muted">' + esc(gameReqError || r?.reason || 'Requisitos indisponíveis.') + '</p></section>';
  const sys = r.system || {}; const ram = r.ram || {};
  const verdict = ram.status === 'below' ? 'RAM abaixo do mínimo' : ram.status === 'meets' ? 'RAM atende ao mínimo' : 'RAM não comparável automaticamente';
  const htmlText = value => new DOMParser().parseFromString(String(value || ''), 'text/html').body.textContent || '';
  return '<section class="box reqBox"><h3>Requisitos mínimos</h3><b>' + esc(verdict) + '</b><div class="reqPc"><span>CPU: ' + esc(sys.cpu || 'não identificada') + '</span><span>RAM: ' + Number(sys.ramGb || 0).toLocaleString('pt-BR') + ' GB</span><span>GPU: ' + esc((sys.gpu || []).join(', ') || 'não identificada') + '</span></div><pre class="reqText">' + esc(htmlText(r.minimum) || 'Não informado') + '</pre><p class="muted small">A comparação automática cobre RAM. CPU e GPU precisam ser comparadas manualmente; isto não garante que o jogo rode.</p></section>';
}
// Busca silenciosa ao abrir a página do jogo: conquistas frescas sem
// toast a cada abertura; erro aparece na própria seção de conquistas.
async function fetchAchievementsOnOpen(id) {
  if (gamePageAchLoadingId === id) return;
  gamePageAchLoadingId = id; gamePageAchError = '';
  lastGamePageKey = '';
  if (gamePageId === id) render();
  try {
    const res = await callApi('fetchAchievements', id);
    if (res?.error) { if (gamePageId === id) gamePageAchError = res.error; }
    else if (res?.games) state = res;
    else if (window.launcher?.getState) state = await window.launcher.getState();
  } catch (e) {
    if (gamePageId === id) {
      gamePageAchError = e.message || 'Não foi possível buscar as conquistas agora.';
    }
  }
  gamePageAchLoadingId = null;
  lastGamePageKey = ''; lastDetailKey = '';
  render();
}
function fmtUnlockTime(v) {
  if (!v) return '';
  const ms = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : new Date(v).getTime();
  if (!ms || isNaN(ms)) return '';
  return new Date(ms).toLocaleDateString('pt-BR',
    { day: '2-digit', month: '2-digit', year: 'numeric' });
}
// Item de conquista estilo Steam/Hydra: feita = ícone colorido + data
// (quando houver); não feita = ícone cinza (iconGray, senão o colorido
// dessaturado no CSS). Nome e descrição sempre que a fonte traz.
function achItemHtml(x, full) {
  const done = Boolean(x.achieved);
  const icon = done ? x.icon : (x.iconGray || x.icon);
  const when = done ? fmtUnlockTime(x.unlockTime) : '';
  return `<div class="${full ? 'achCard' : 'ach'} ${done ? 'unlocked' : 'locked'}">
    ${icon ? `<img src="${esc(icon)}" alt="" loading="lazy" data-remove-on-error="1">`
      : `<span class="achIcoFallback" aria-hidden="true">${ico(done ? 'trophy' : 'lock')}</span>`}
    <div><b>${esc(x.name || 'Conquista')}</b>
    ${x.description ? `<p>${esc(x.description)}</p>` : ''}
    <span class="achState">${done ? 'Feita' : 'Não feita'}</span>
    ${when ? `<p class="achWhen">Desbloqueada em ${when}</p>` : ''}</div></div>`;
}
// Conquistas: completa na página do jogo (full: todas, desbloqueadas e
// bloqueadas com ícone), resumida no painel lateral dos Recentes.
function achievementsHtml(g, btnId = 'achBtn', { full = false } = {}) {
  const d = achData(g);
  const bar = achBarHtml(g, true, false);
  const btn = `<button id="${btnId}">Atualizar conquistas</button>`;
  // Motivo exato vindo do backend (campo opcional) tem prioridade sobre
  // qualquer texto genérico por fonte; na página, o erro da busca ao
  // abrir também entra aqui.
  const reasonText = achError(g) ||
    (full && gamePageId === g.id ? gamePageAchError : '');
  const reason = reasonText ? `<p class="achReason">${ico('warn')} ${esc(reasonText)}</p>` : '';
  const loading = full && gamePageAchLoadingId === g.id;
  if (d?.list?.length) {
    const whenMs = x => typeof x.unlockTime === 'number'
      ? x.unlockTime : (new Date(x.unlockTime).getTime() || 0);
    const sorted = [...d.list].sort((x, y) =>
      Number(Boolean(y.achieved)) - Number(Boolean(x.achieved)) ||
      whenMs(y) - whenMs(x));
    if (full) {
      // Total desconhecido: o cabeçalho já diz "X desbloqueadas".
      return `${reason}${d.total ? bar : ''}
        <div class="achFilters" role="group" aria-label="Filtrar conquistas">
          <button data-ach-filter="all" class="${gameAchFilter === 'all' ? 'active' : ''}">Todas · ${sorted.length}</button>
          <button data-ach-filter="unlocked" class="${gameAchFilter === 'unlocked' ? 'active' : ''}">Feitas · ${sorted.filter(x => x.achieved).length}</button>
          <button data-ach-filter="locked" class="${gameAchFilter === 'locked' ? 'active' : ''}">Não feitas · ${sorted.filter(x => !x.achieved).length}</button>
        </div>
        <div class="gpAchGrid">${(gameAchFilter === 'unlocked' ? sorted.filter(x => x.achieved) : gameAchFilter === 'locked' ? sorted.filter(x => !x.achieved) : sorted).map(x => achItemHtml(x, true)).join('') || '<p class="muted">Nenhuma conquista nesta categoria.</p>'}</div>
        <div class="achActions">${btn}</div>`;
    }
    const shown = sorted.slice(0, 6);
    return `${reason}${bar}${btn}
      <div>${shown.map(x => achItemHtml(x, false)).join('')}</div>
      ${sorted.length > shown.length
        ? `<p class="muted small">+${sorted.length - shown.length} conquistas — clique no jogo para ver todas na página dele.</p>` : ''}`;
  }
  if (d?.knownZero) return '<p class="muted">Este jogo não tem conquistas.</p>';
  if (loading) return `${reason}<p class="muted">Buscando conquistas…</p>`;
  if (d) return `${reason}${full && !d.total ? '' : bar}
    <p class="muted">A lista detalhada ainda não chegou — clique em Atualizar conquistas para buscar.</p>${btn}`;
  if (reason) return `${reason}${btn}`;
  // Sem conquistas ainda: sempre explica o motivo conforme a fonte.
  let why;
  if (g.source === 'steam') {
    why = state.accounts?.steam?.connected
      ? 'Ainda sem conquistas. Clique em Atualizar conquistas p/ buscar na sua conta Steam.'
      : 'Conecte sua conta Steam nas configurações p/ ver as conquistas (login na página oficial, sem senha no launcher).';
  } else if (g.source === 'epic') {
    why = 'As conquistas da Epic ficam no overlay dela (Shift+F3 no jogo); a Epic não as expõe p/ o launcher.';
  } else {
    why = 'Sem conquistas detectadas ainda: em jogos de fora das lojas, elas aparecem se o emulador gravar os arquivos locais no PC.';
  }
  return `<p class="muted">${why}</p>${btn}`;
}
// DLCs agrupadas no jogo base (só aparece se o backend mandar alguma).
function dlcHtml(g) {
  const dlcs = dlcList(g);
  if (!dlcs.length) return '';
  return `<section class="box"><h3>DLCs (${dlcs.length})</h3>
    <ul class="dlcList">${dlcs.map(d => `<li>
      ${d.art ? `<img class="dlcArt" src="${esc(d.art)}" alt="" loading="lazy" data-remove-on-error="1">` : ''}
      <span class="dlcName">${esc(d.name)}</span>
      ${d.installed === false ? '<span class="badge warn">não instalada</span>'
        : d.installed === true ? '<span class="badge">instalada</span>' : ''}</li>`).join('')}</ul>
    </section>`;
}
// Stat de conquistas: x/y com total real; só "X desbloqueadas" quando
// o total é desconhecido (null); "indisponível" com motivo do backend;
// "—" só quando não há nem resumo nem motivo.
function achStatHtml(g) {
  const d = achData(g);
  if (d?.knownZero) return '<b class="smallVal">nenhuma</b>';
  if (d?.total) return `<b>${d.unlocked}/${d.total}</b>`;
  if (d) return `<b class="smallVal">${achCountText(d)}</b>`;
  return achError(g) ? '<b class="smallVal">indisponível</b>' : '<b>—</b>';
}
// Painel de detalhes: SÓ na home/Recentes.
function renderDetail(g) {
  const d = $('detail');
  if (!g) {
    if (lastDetailKey !== 'none') {
      d.innerHTML = '<h2>Recentes</h2><p class="muted">Nenhum jogo selecionado.</p>';
      lastDetailKey = 'none';
    }
    return;
  }
  const detailKey = [g.id, g.favorite ? 1 : 0, isInstalled(g) ? 1 : 0,
    g.playtimeSeconds || 0, g.accountPlaytimeMinutes ?? '', g.sizeBytes || 0,
    JSON.stringify(g.lastSession || null),
    JSON.stringify(g.achievements || null), achError(g) || '',
    g.achievementsSummary?.unlocked ?? '', g.achievementsSummary?.total ?? '',
    dlcList(g).map(d => d.name).join(','), displayName(g), g.namePending ? 1 : 0,
    state.fpsPermission?.needed ? 1 : 0, state.fpsPermission?.message || '',
    state.activeGameId || '', state.accounts?.steam?.connected ? 1 : 0].join('|');
  if (detailKey === lastDetailKey) return; // hover repetido não reconstrói
  lastDetailKey = detailKey;
  const running = state.activeGameId === g.id;
  const accHours = fmtMinutes(g.accountPlaytimeMinutes);
  d.innerHTML = `
    <h2>${nameHtml(g)}</h2>
    <div class="badges"><span class="badge">${sourceName(g.source)}</span>
      ${isInstalled(g) ? '' : '<span class="badge warn">Não instalado</span>'}
      ${g.sizeBytes ? `<span class="badge">${(g.sizeBytes / 1e9).toFixed(1).replace('.', ',')} GB</span>` : ''}
      ${running ? '<span class="badge"><span class="liveDot"></span>em sessão</span>' : ''}</div>
    <div class="playRow"><button class="primary" id="detailPlayBtn">${primaryLabel(g)}</button>
      <button id="detailFavBtn" aria-label="${g.favorite ? 'Desfavoritar' : 'Favoritar'}" title="${g.favorite ? 'Desfavoritar' : 'Favoritar'}">${ico(g.favorite ? 'starFill' : 'star')}</button></div>
    <div class="stats">
      <div class="stat"><b>${fmtHours(g.playtimeSeconds)}</b><span>tempo pelo launcher</span></div>
      ${accHours ? `<div class="stat"><b>${accHours}</b><span>tempo na conta ${sourceName(g.source)}</span></div>` : ''}
      ${lastSessionStatHtml(g)}
      <div class="stat">${achStatHtml(g)}<span>conquistas</span></div>
    </div>
    ${achBarHtml(g, true, false)}
    ${fpsPermHtml()}
    ${sessionSectionHtml(g)}
    <section class="box"><h3>Conquistas</h3><div id="achBox">${achievementsHtml(g)}</div></section>
    ${dlcHtml(g)}
    <section class="box gameActions">
      <button class="ghost" id="coverBtn">Trocar capa</button>
      ${removable(g) ? '<button class="ghost danger" id="removeBtn">Remover da biblioteca</button>' : ''}
    </section>`;
  if (g.id !== prevSelectedId) { d.classList.remove('panelIn'); void d.offsetWidth; d.classList.add('panelIn'); }
  $('detailPlayBtn').onclick = () => primaryAction(g.id);
  $('detailFavBtn').onclick = () => toggleFav(g.id);
  $('coverBtn').onclick = () => setCover(g.id);
  const removeBtn = $('removeBtn');
  if (removeBtn) removeBtn.onclick = () => removeGame(g);
  const ach = $('achBtn');
  if (ach) ach.onclick = () => fetchAchievements(g.id, ach);
}
async function primaryAction(id) {
  const g = state.games.find(x => x.id === id);
  if (!g) return;
  if (!isInstalled(g)) return confirmInstall(g);
  try {
    const res = await callApi('launch', id);
    if (await adopt(res)) toast('Abrindo o jogo… overlay de FPS no F9.');
  } catch (e) { toast(e.message || 'Não foi possível abrir o jogo.'); }
}
function confirmInstall(g) {
  closeContextMenu();
  openConfirm({
    title: `Instalar ${displayName(g)}?`,
    text: `A instalação acontece na ${sourceName(g.source)}: o launcher abre a loja e você confirma por lá. Quando terminar, clique em Atualizar na Biblioteca.`,
    okLabel: `Instalar na ${sourceName(g.source)}`, game: g,
    onOk: () => installGame(g),
  });
}
async function installGame(g) {
  toast(`Pedindo a instalação de ${displayName(g)} na ${sourceName(g.source)}…`);
  const res = await callApi('installGame', g.id);
  await adopt(res, res?.error ? null
    : 'Instalação iniciada na loja. Quando terminar, clique em Atualizar na Biblioteca.');
}
async function rescanLibrary() {
  toast('Procurando jogos instalados e nas contas…');
  const res = await callApi('rescan');
  if (await adopt(res)) toast(`${state.games.length} jogo(s) na biblioteca.`);
}
// ---- Contas (Steam/Epic) nas configurações
function fmtSync(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return isNaN(d) ? '' : d.toLocaleString('pt-BR',
    { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
let accountBusy = '', accountBusyProvider = '';
// Card de conta: conectar é só clicar e logar na página oficial da loja.
// Nenhum campo técnico, nenhuma senha no launcher.
function accountCardHtml(provider, label, acc, name) {
  const syncing = !!acc.syncing ||
    (accountBusy === 'sync' && accountBusyProvider === provider);
  const connecting = accountBusy === `${provider}-connect`;
  const lines = [];
  if (acc.connected) {
    lines.push(`Olá, <strong>${esc(name || 'jogador')}</strong>`);
    if (syncing) lines.push('<span class="accSync">Sincronizando…</span>');
    if (typeof acc.gameCount === 'number') {
      lines.push(`${acc.gameCount} ${acc.gameCount === 1 ? 'jogo' : 'jogos'} da conta`);
    }
    if (fmtSync(acc.lastSync)) lines.push(`última sincronização em ${fmtSync(acc.lastSync)}`);
  } else {
    lines.push(`Clique em Conectar e faça login na página oficial da ${label} para trazer sua biblioteca inteira, inclusive jogos não instalados. Nunca digite sua senha no launcher.`);
    if (syncing) lines.push('<span class="accSync">Sincronizando…</span>');
  }
  return `<div class="accHead"><span class="dot ${acc.connected ? 'on' : ''}"></span>
      <span class="accName">${label}</span>
      <span class="muted small">${acc.connected ? 'conectada' : 'não conectada'}</span></div>
    <div class="accBody">${lines.join(' · ')}
    ${acc.error ? `<div class="accError">${esc(acc.error)}</div>` : ''}</div>
    <div class="accActions">${acc.connected
      ? `<button data-acc="sync" data-p="${provider}" ${accountBusy || acc.syncing ? 'disabled' : ''}>${syncing ? 'Sincronizando…' : 'Sincronizar agora'}</button>
         <button data-acc="${provider}-disconnect" ${accountBusy ? 'disabled' : ''}>Desconectar</button>`
      : `<button class="primary" data-acc="${provider}-connect" ${accountBusy ? 'disabled' : ''}>${connecting ? `Abrindo a ${label}…` : `Conectar ${label}`}</button>`}
    </div>`;
}
let lastAccountsKey = '';
function renderAccounts() {
  const acc = state.accounts || {};
  const key = JSON.stringify(acc) + '|' + accountBusy + '|' + accountBusyProvider;
  if (key === lastAccountsKey && $('steamAccount')?.innerHTML) return;
  lastAccountsKey = key;
  const steam = acc.steam || {}, epic = acc.epic || {};
  const sEl = $('steamAccount'), eEl = $('epicAccount');
  if (!sEl || !eEl) return;
  sEl.className = `accountCard${steam.connected ? ' connected' : ''}`;
  sEl.innerHTML = accountCardHtml('steam', 'Steam', steam, steam.personaName);
  eEl.className = `accountCard${epic.connected ? ' connected' : ''}`;
  eEl.innerHTML = accountCardHtml('epic', 'Epic', epic, epic.displayName);
  document.querySelectorAll('[data-acc]').forEach(b =>
    b.onclick = () => accountAction(b.dataset.acc, b.dataset.p));
}
async function accountAction(action, provider) {
  accountBusy = action; accountBusyProvider = provider || ''; renderAccounts();
  try {
    const name = {
      'steam-connect': 'connectSteam',
      'steam-disconnect': 'disconnectSteam',
      'epic-connect': 'connectEpic',
      'epic-disconnect': 'disconnectEpic',
      sync: 'syncAccounts',
    }[action];
    const res = await callApi(name);
    const msgs = { 'steam-connect': 'Steam conectada!', 'epic-connect': 'Epic conectada!',
      'steam-disconnect': 'Steam desconectada.', 'epic-disconnect': 'Epic desconectada.',
      sync: 'Conta sincronizada.' };
    await adopt(res, res?.error ? null : msgs[action]);
  } catch (e) { toast(e.message || 'Não foi possível concluir. Tente de novo.'); }
  accountBusy = ''; accountBusyProvider = ''; renderAccounts();
}
// ---- Pastas de jogos do usuário (configurações + Biblioteca)
let lastFoldersKey = '';
function renderGameFolders() {
  const el = $('gameFoldersList');
  if (!el) return;
  const folders = state.gameFolders || [];
  const key = folders.join('|');
  if (key === lastFoldersKey && el.innerHTML) return;
  lastFoldersKey = key;
  el.innerHTML = folders.length
    ? folders.map(f => `<div class="folderRow"><span class="folderPath" title="${esc(f)}">${esc(f)}</span>
        <button data-remove-folder="${esc(f)}">Remover</button></div>`).join('')
    : '<p class="muted small">Nenhuma pasta adicionada — a busca automática continua valendo.</p>';
  el.querySelectorAll('[data-remove-folder]').forEach(b => {
    b.onclick = async () => {
      toast('Removendo a pasta e atualizando a biblioteca…');
      await adopt(await callApi('removeGameFolder', b.dataset.removeFolder));
    };
  });
}
async function addGameFolder() {
  toast('Escolha a pasta onde seus jogos estão…');
  const res = await callApi('addGameFolder');
  if (await adopt(res)) {
    toast(`${state.games.length} jogo(s) na biblioteca.`);
  }
}
async function refresh(rescan) {
  if (rescan) return rescanLibrary();
  if (!window.launcher?.getState) return;
  state = await window.launcher.getState();
  lastStateSig = stateSignature(state);
  render();
}
// Ripple discreto em todos os botões
document.addEventListener('pointerdown', e => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled || reduced) return;
  const r = btn.getBoundingClientRect();
  const size = Math.max(r.width, r.height) * 2;
  const span = document.createElement('span');
  span.className = 'ripple';
  span.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left}px;top:${e.clientY - r.top}px`;
  btn.appendChild(span);
  setTimeout(() => span.remove(), 600);
});
// Busca com debounce: digitar não re-renderiza a grade a cada tecla.
let searchTimer = null;
function runTopSearch() {
  if (gamePageId) leaveGamePage(); // buscar sai da página e mostra o resultado
  render();
}
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runTopSearch, 140);
});
$('installedOnly').onchange = e => { installedOnly = e.target.checked; render(); };
$('sortSelect').value = sortMode;
$('sortSelect').onchange = e => {
  sortMode = e.target.value;
  try { localStorage.setItem('lumeSort', sortMode); } catch {}
  render();
};
for (const [id, key] of SETTING_FIELDS) {
  $(id).addEventListener('change', e => saveSetting(key, e.target.checked));
}
document.addEventListener('click', e => {
  const btn = e.target.closest?.('[data-fps-elevate]');
  if (btn) requestFpsElevation(btn);
});
wireCardsOnce();
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
$('row').addEventListener('wheel', e => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { $('row').scrollLeft += e.deltaY; e.preventDefault(); }
}, { passive: false });
$('rescanBtn').onclick = rescanLibrary; // Atualizar mora na Biblioteca
$('addFolderBtn').onclick = addGameFolder;
$('addFolderSettingsBtn').onclick = addGameFolder;
$('addBtn').onclick = async () => { await adopt(await callApi('addManual')); };
$('settingsBtn').onclick = async () => {
  $('settingsModal').hidden = false;
  renderSettings(true); renderAccounts(); renderGameFolders();
  await refresh(false).catch(() => {}); // contas fresquinhas
};
$('closeSettingsBtn').onclick = () => $('settingsModal').hidden = true;
$('settingsModal').addEventListener('click', e => {
  if (e.target === $('settingsModal')) $('settingsModal').hidden = true;
});
document.addEventListener('keydown', e => {
  if (!$('ctxMenu').hidden) {
    if (e.key === 'Escape') { closeContextMenu(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...$('ctxMenu').querySelectorAll('button')];
      const i = items.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown'
        ? items[(i + 1) % items.length]
        : items[(i - 1 + items.length) % items.length];
      next?.focus();
    }
    return;
  }
  if (e.key === 'Escape') {
    // Um nível por vez: confirmação > configurações > página do jogo.
    if (!$('confirmModal').hidden) closeConfirm();
    else if (!$('settingsModal').hidden) $('settingsModal').hidden = true;
    else if (gamePageId) closeGamePage();
    return;
  }
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (!$('settingsModal').hidden || !$('confirmModal').hidden) return;
  if (gamePageId) {
    // Na página: F favorita; Enter/setas são dos botões e da rolagem.
    if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) toggleFav(gamePageId);
    return;
  }
  if (tab === 'achievements') return;
  const { games: list } = currentList();
  const i = list.findIndex(g => g.id === selectedId);
  const firstCard = $('grid').querySelector('.gcard');
  const cardStep = firstCard
    ? firstCard.offsetWidth + parseFloat(getComputedStyle($('grid')).columnGap || 20)
    : 204;
  const cols = tab === 'recent' ? 1
    : Math.max(1, Math.floor(($('grid').clientWidth - 20) / cardStep));
  if (e.key === 'ArrowRight' && list[i + 1]) select(list[i + 1].id, true);
  else if (e.key === 'ArrowLeft' && list[i - 1]) select(list[i - 1].id, true);
  else if (e.key === 'ArrowDown' && tab !== 'recent' && list[i + cols]) select(list[i + cols].id, true);
  else if (e.key === 'ArrowUp' && tab !== 'recent' && list[i - cols]) select(list[i - cols].id, true);
  else if (e.key === 'Enter' && selected()) {
    // Botão focado (Jogar/Favoritar do hero/painel): Enter é dele.
    if (document.activeElement?.tagName !== 'BUTTON') openGamePage(selected().id);
  }
  else if ((e.key === 'f' || e.key === 'F') && selected()) toggleFav(selected().id);
  else if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && selected()) {
    e.preventDefault();
    const el = document.querySelector(`[data-id="${CSS.escape(selected().id)}"]`);
    const r = el?.getBoundingClientRect();
    openContextMenu(selected().id, r ? r.left + 24 : innerWidth / 2,
      r ? r.bottom - 12 : innerHeight / 2);
  }
});
// ---------- Atualização automática ----------
let updateDismissedFor = null;
function renderUpdate(u) {
  if (!u) return;
  $('appVersion').textContent = u.currentVersion || '…';
  $('updateStatusText').textContent = u.message ||
    'O launcher verifica atualizações ao abrir e baixa em segundo plano.';
  const lastResult = $('updateLastResult');
  if (lastResult) lastResult.textContent = u.lastResultMessage || '';
  const ready = u.status === 'downloaded';
  $('installUpdateBtn').hidden = !ready;
  $('checkUpdateBtn').disabled = ['checking', 'downloading'].includes(u.status);
  const showBanner = ['available', 'downloading', 'downloaded'].includes(u.status)
    && updateDismissedFor !== u.availableVersion;
  $('updateBanner').hidden = !showBanner;
  if (showBanner) {
    $('updateBannerText').textContent = ready
      ? `Atualização baixada: versão ${u.availableVersion} pronta.${u.notes ? ` ${u.notes}` : ''}`
      : u.message;
    $('updateInstallBtn').hidden = !ready;
  }
}
async function installUpdate() {
  toast('Instalando a atualização e reiniciando o launcher…');
  renderUpdate(await window.launcher.installUpdate());
}
$('updateInstallBtn').onclick = installUpdate;
$('installUpdateBtn').onclick = installUpdate;
$('updateDismissBtn').onclick = async () => {
  const u = await window.launcher.getUpdate();
  updateDismissedFor = u.availableVersion;
  $('updateBanner').hidden = true;
};
$('checkUpdateBtn').onclick = async () => {
  renderUpdate({ ...(await window.launcher.getUpdate()), status: 'checking', message: 'Verificando atualizações…' });
  renderUpdate(await window.launcher.checkUpdate());
};
window.launcher?.onUpdateStatus?.(renderUpdate);
window.launcher?.getUpdate?.().then(renderUpdate).catch(() => {});
window.launcher?.onUpdate?.(async () => {
  if (!window.launcher?.getState) return;
  const next = await window.launcher.getState();
  const sig = stateSignature(next);
  if (sig === lastStateSig) return; // nada visível mudou: sem re-render
  lastStateSig = sig;
  state = next;
  render();
});
window.launcher?.onAchievementUnlocked(achievementToast);
refresh(false);

// ---------- Confirmação no estilo do app (instalar / remover) ----------
let confirmOnOk = null;
function openConfirm({ title, text, okLabel, danger = false, game = null, onOk }) {
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  const ok = $('confirmOkBtn');
  ok.textContent = okLabel;
  ok.className = danger ? 'danger' : 'primary';
  $('confirmCover').innerHTML = game ? artHtml(game, 'cover') : '';
  confirmOnOk = onOk;
  $('confirmModal').hidden = false;
  (danger ? $('confirmCancelBtn') : ok).focus();
}
function closeConfirm() { $('confirmModal').hidden = true; confirmOnOk = null; }
$('confirmCancelBtn').onclick = closeConfirm;
$('confirmOkBtn').onclick = async () => {
  const fn = confirmOnOk;
  closeConfirm();
  if (fn) await fn();
};
$('confirmModal').addEventListener('click', e => {
  if (e.target === $('confirmModal')) closeConfirm();
});

// ---------- Menu de contexto (botão direito num jogo) ----------
function closeContextMenu() { $('ctxMenu').hidden = true; }
function openContextMenu(id, x, y) {
  const g = state.games.find(v => v.id === id);
  if (!g) return;
  const menu = $('ctxMenu');
  const installed = isInstalled(g);
  menu.innerHTML = `
    <div class="ctxHead">${nameHtml(g)}</div>
    <div class="ctxSub">${sourceName(g.source)} · ${installed ? `${fmtHours(g.playtimeSeconds)} pelo launcher` : 'não instalado'}</div>
    <button data-act="play" role="menuitem"><span class="ctxIco">${ico(installed ? 'play' : 'download')}</span>${installed ? 'Jogar' : 'Instalar…'}</button>
    <button data-act="page" role="menuitem"><span class="ctxIco">${ico('gamepad')}</span>Abrir página do jogo<span class="ctxHint">Enter</span></button>
    <button data-act="fav" role="menuitem"><span class="ctxIco">${ico(g.favorite ? 'starFill' : 'star')}</span>${g.favorite ? 'Desfavoritar' : 'Favoritar'}<span class="ctxHint">F</span></button>
    <div class="ctxSep"></div>
    <button data-act="ach" role="menuitem"><span class="ctxIco">${ico('trophy')}</span>Atualizar conquistas</button>
    <button data-act="cover" role="menuitem"><span class="ctxIco">${ico('image')}</span>Trocar capa</button>
    ${removable(g) ? `<div class="ctxSep"></div>
    <button data-act="remove" role="menuitem" class="danger"><span class="ctxIco">${ico('trash')}</span>Remover da biblioteca</button>` : ''}`;
  menu.hidden = false;
  // Posiciona sem sair da tela (vira p/ esquerda/cima perto das bordas).
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  menu.querySelectorAll('button').forEach(b => b.onclick = () => {
    const act = b.dataset.act;
    closeContextMenu();
    if (act === 'play') primaryAction(id);
    else if (act === 'page') openGamePage(id);
    else if (act === 'fav') toggleFav(id);
    else if (act === 'ach') fetchAchievements(id, null);
    else if (act === 'cover') setCover(id);
    else if (act === 'remove') removeGame(g);
  });
  menu.querySelector('button')?.focus();
}
document.addEventListener('pointerdown', e => {
  if (!$('ctxMenu').hidden && !$('ctxMenu').contains(e.target)) closeContextMenu();
});
document.addEventListener('contextmenu', e => {
  if (!e.target.closest('[data-id]') && !$('ctxMenu').contains(e.target)) closeContextMenu();
});
window.addEventListener('resize', closeContextMenu);
$('grid').addEventListener('scroll', closeContextMenu, { passive: true });
$('row').addEventListener('scroll', closeContextMenu, { passive: true });
$('grid').addEventListener('mouseleave', () => setBackground(selected()));

// ---------- Página do jogo (clique esquerdo / Enter) ----------
// Tela própria estilo PS5: banner grande de fundo (layers hero), logo
// ou nome, jogar/instalar, favoritar, horas, resumo da última sessão com
// dicas, conquistas completas e DLCs. Esc ou Voltar retorna à aba.
function openGamePage(id) {
  if (gamePageId === id) return;
  selectedId = id; selectionExplicit = true; selectionByTab[tab] = id;
  gamePageId = id; gamePageJustOpened = true;
  gamePageAchError = ''; lastGamePageKey = '';
  closeContextMenu();
  render();
  // Conquistas frescas ao abrir, pela mesma API do painel lateral.
  fetchAchievementsOnOpen(id);
  fetchGameReqs(id);
}
function leaveGamePage() {
  gamePageId = null; gamePageAchError = '';
  // Foco não fica em botão escondido da página (Enter clicaria nele).
  if ($('gamePage').contains(document.activeElement)) document.activeElement.blur();
  // A tela de baixo pode ter mudado enquanto a página estava aberta
  // (favorito, capa, instalação): reconstrói ao voltar.
  lastDataKey = ''; lastHeroKey = ''; lastDetailKey = '';
}
function closeGamePage() {
  if (!gamePageId) return;
  leaveGamePage();
  render();
}
function fmtLastPlayed(g) {
  const ms = lastPlayedMs(g);
  if (!ms) return '';
  return new Date(ms).toLocaleDateString('pt-BR',
    { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function renderGamePage(g) {
  const d = achData(g);
  const dlcs = dlcList(g);
  const key = [g.id, displayName(g), g.namePending ? 1 : 0, g.favorite ? 1 : 0, isInstalled(g) ? 1 : 0,
    g.playtimeSeconds || 0, g.accountPlaytimeMinutes ?? '', g.sizeBytes || 0,
    g.logo || '', g.cover || '', artUrls(g, 'hero')[0] || '',
    g.description || '',
    JSON.stringify(g.lastSession || null),
    JSON.stringify(g.achievements || null), gameAchFilter,
    gameReqLoading, JSON.stringify(gameReqData), gameReqError,
    g.achievementsSummary?.unlocked ?? '', g.achievementsSummary?.total ?? '',
    achError(g) || '', gamePageAchError,
    gamePageAchLoadingId === g.id ? 1 : 0,
    dlcs.map(x => `${x.name}:${x.installed}`).join(','),
    state.activeGameId || '', state.accounts?.steam?.connected ? 1 : 0,
    state.fpsPermission?.needed ? 1 : 0, state.fpsPermission?.message || '',
    lastPlayedMs(g)].join('|');
  if (key === lastGamePageKey && !gamePageJustOpened) return;
  lastGamePageKey = key;
  const focusId = document.activeElement?.id || '';
  const accHours = fmtMinutes(g.accountPlaytimeMinutes);
  const running = state.activeGameId === g.id;
  const logo = g.logo || (g.logoCandidates || [])[0] || '';
  const desc = g.description || '';
  // Sem banner: gradiente próprio do jogo atrás da página inteira.
  const page = $('gamePage');
  if (artUrls(g, 'hero').length) page.style.background = '';
  else {
    let hash = 0; for (const c of g.name) hash = (hash * 31 + c.charCodeAt(0)) % 360;
    page.style.background =
      `radial-gradient(circle at 24% 10%,hsl(${hash} 80% 52% / .5),transparent 58%),` +
      `linear-gradient(165deg,hsl(${hash} 55% 26%),#0a0c22 68%)`;
  }
  $('gamePageBody').innerHTML = `
    <div class="gpTop"><button id="gpBackBtn" class="gpBack">${ico('back')} Voltar</button></div>
    <section class="gpHero">
      <div class="gpHeroMain">
        ${logo ? `<img class="gpLogo" id="gpLogo" src="${esc(logo)}" alt="${esc(displayName(g))}">`
               : `<h1 class="gpTitle">${nameHtml(g)}</h1>`}
        <div class="badges"><span class="badge">${sourceName(g.source)}</span>
          ${isInstalled(g) ? '' : '<span class="badge warn">Não instalado</span>'}
          ${g.sizeBytes ? `<span class="badge">${(g.sizeBytes / 1e9).toFixed(1).replace('.', ',')} GB</span>` : ''}
          ${running ? '<span class="badge"><span class="liveDot"></span>em sessão</span>' : ''}
</div>
        ${desc ? `<p class="gpDesc">${esc(desc)}</p>` : ''}
        <div class="gpActions">
          <button class="primary gpPlay" id="gpPlayBtn">${primaryLabel(g)}</button>
          <button id="gpFavBtn">${g.favorite ? `${ico('starFill')} Favorito` : `${ico('star')} Favoritar`}</button>
          <button class="ghost" id="gpCoverBtn">Trocar capa</button>
          ${removable(g) ? '<button class="ghost danger" id="gpRemoveBtn">Remover da biblioteca</button>' : ''}
        </div>
      </div>
      <div class="gpCover" aria-hidden="true">${artHtml(g, 'cover')}</div>
    </section>
    <section class="stats gpStats">
      ${accHours ? `<div class="stat"><b>${accHours}</b><span>tempo na conta ${sourceName(g.source)}</span></div>` : ''}
      <div class="stat"><b>${fmtHours(g.playtimeSeconds)}</b><span>tempo pelo launcher</span></div>
      ${lastSessionStatHtml(g)}
      <div class="stat">${achStatHtml(g)}<span>conquistas</span></div>
      ${fmtLastPlayed(g) ? `<div class="stat"><b>${fmtLastPlayed(g)}</b><span>última vez jogado</span></div>` : ''}
    </section>
    <div class="gpGrid">
      <section class="box gpAchBox">
        <div class="gpSectionHead"><h3>Conquistas</h3>
          ${d && !d.knownZero ? `<span class="gpAchCount">${achCountText(d)}${d.total ? ' desbloqueadas' : ''}</span>` : ''}</div>
        ${achievementsHtml(g, 'gpAchBtn', { full: true })}
      </section>
      <div class="gpSide">
        ${fpsPermHtml()}
        ${requirementsHtml(g)}
        ${sessionSectionHtml(g)}
        ${dlcHtml(g)}
      </div>
    </div>`;
  $('gpBackBtn').onclick = closeGamePage;
  $('gpPlayBtn').onclick = () => primaryAction(g.id);
  $('gpFavBtn').onclick = () => toggleFav(g.id);
  $('gpCoverBtn').onclick = () => setCover(g.id);
  const gpRemove = $('gpRemoveBtn');
  if (gpRemove) gpRemove.onclick = () => removeGame(g);
  const gpAch = $('gpAchBtn');
  if (gpAch) gpAch.onclick = () => fetchAchievements(g.id, gpAch);
  $('gamePageBody').querySelectorAll('[data-ach-filter]').forEach(b => b.onclick = () => { gameAchFilter = b.dataset.achFilter; lastGamePageKey = ''; render(); });
  const logoImg = $('gpLogo');
  if (logoImg) logoImg.onerror = () => {
    const h = document.createElement('h1');
    h.className = 'gpTitle'; h.textContent = displayName(g);
    logoImg.replaceWith(h);
  };
  if (gamePageJustOpened) {
    gamePageJustOpened = false;
    page.scrollTop = 0;
    page.classList.remove('pageIn'); void page.offsetWidth; page.classList.add('pageIn');
    $('gpPlayBtn')?.focus({ preventScroll: true });
  } else if (focusId && $(focusId)) {
    // Rebuild por mudança de estado não rouba o foco de quem navega.
    $(focusId).focus({ preventScroll: true });
  }
}
