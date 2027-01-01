const $ = id => document.getElementById(id);
const qa = (sel, root = document) => root.querySelectorAll(sel);
const q = (sel, root = document) => root.querySelector(sel);
const on = (el, ev, fn, opt) => el.addEventListener(ev, fn, opt);
const click = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
const api = window.launcher; // preload injeta antes deste script
const keyOf = (...a) => a.join('|');
const str = JSON.stringify;
const gameById = id => state.games.find(g => g.id === id);
const naoFoi = (what, agora = '') => `Não foi possível ${what}${agora}.`;
const fail = (e, what, agora) => toast(e?.message || naoFoi(what, agora));
const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const dec = n => n.toFixed(1).replace('.', ',');
const sizeGb = g => `${dec(g.sizeBytes / 1e9)} GB`;
const statHtml = (v, l) => `<div class=e><b>${v}</b><span>${l}</span></div>`;
const badgeHtml = (t, cls = '') => `<span class="w${cls ? ' ' + cls : ''}">${t}</span>`;
const cardBadges = g => `${g.favorite ? `<span class=I title="Favorito">${ico('starFill')}</span>` : ''} ${isInstalled(g) ? '' : '<span class=ce>Não instalado</span>'}${extD(g)}`;
const favLabel = g => g.favorite ? `${ico('starFill')} Favorito` : `${ico('star')} Favoritar`;
const barHtml = w => `<div class=ax><i style="width:${w}%"></i></div>`;
const boxHtml = (title, body, cls = '') =>
  `<section class="t${cls ? ' ' + cls : ''}">${title ? `<h3>${title}</h3>` : ''}${body}</section>`;
const imgHtml = (src, cls = '') =>
  `<img${cls ? ` class="${cls}"` : ''} src="${esc(src)}" alt loading=lazy data-a=1>`;
const achFallback = icon => `<span class=Z aria-hidden=true>${ico(icon)}</span>`;
const rowHtml = (k, v) => `<div class=dg><span>${k}</span><b>${v}</b></div>`;
const cardAttrs = (g, cls) => `class="${cls}${isInstalled(g) ? '' : ' bi'}" data-id="${esc(g.id)}" role=option aria-selected=false title="${esc(displayName(g))}"`;
const ghostBtn = (id, label, cls = '') =>
  `<button class="bb${cls ? ' ' + cls : ''}" id="${id}">${label}</button>`;
const ctxBtn = (act, icon, label, extra = '', cls = '') =>
  `<button data-m="${act}" role=menuitem${cls ? ` class="${cls}"` : ''}><span class=cR>${ico(icon)}</span>${label}${extra}</button>`;
let state = { games: [], accounts: {} };
let tab = 'recent'; // recent | library | favorite | achievements | store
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
const selectionByTab = { recent: null, library: null, favorite: null, achievements: null, store: null };
let selectionExplicit = false;
let prevTab = null, prevSelectedId = null, lastMemberKey = '', lastDataKey = '';
let lastHeroKey = '', lastDetailKey = '';
// Página do jogo aberta (clique esquerdo/Enter): id do jogo ou null.
// Enquanto aberta, ela é a tela; Esc/Voltar retorna à aba de origem.
let gamePageId = null, lastGamePageKey = '', gamePageJustOpened = false;
let gamePageAchLoadingId = null, gamePageAchError = '';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Assinatura barata do que a tela mostra: state:updated com a mesma
// assinatura não re-renderiza nada (166+ jogos, hover intacto).
let lastStateSig = '';
function stateSignature(st) {
  try {
    return keyOf(st.games?.length, st.activeGameId || '', st.lastPlayedId || '',
      str(st.settings || {}), st.fpsPermission?.needed ? 1 : 0,
      st.fpsPermission?.message || '', str(st.accounts || {}),
      (st.gameFolders || []).join(','),
      (st.games || []).map(g => { const a = achData(g);
        return [g.id, displayName(g), g.namePending ? 1 : 0,
        g.favorite ? 1 : 0, g.installed === false ? 0 : 1, g.cover || '',
        g.playtimeSeconds || 0, g.accountPlaytimeMinutes ?? '',
        g.lastSession?.startedAt || '', g.lastSession?.endedAt || '',
        a?.unlocked ?? '', a?.total ?? '', a?.list?.length ?? '', achError(g) || '',
        g.externalSession ? 1 : 0, g.owned ? 1 : 0, gamePath(g) ? 1 : 0].join(':'); }).join(','),
    );
  } catch { return String(Date.now()); }
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Ícones desenhados (SVG inline, traço currentColor): a interface não
// usa emoji nenhum — só texto limpo e estes desenhos simples.
const STAR = 'm12 3.6 2.5 5.2 5.7.7-4.2 3.9 1.1 5.6L12 16.3 6.9 19l1.1-5.6L3.8 9.5l5.7-.7L12 3.6Z';
const ICON_PATHS = {
  play: '<path d="M8 5.2v13.6c0 .8.9 1.3 1.6.9l10.2-6.8c.6-.4.6-1.4 0-1.8L9.6 4.3C8.9 3.9 8 4.4 8 5.2Z" class=f/>',
  download: '<path d="M12 3v11m0 0 4.5-4.5M12 14 7.5 9.5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  star: `<path d="${STAR}"/>`,
  starFill: `<path d="${STAR}" class=f/>`,
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 5H4.5a2.5 2.5 0 0 0 2.6 4.9M17 5h2.5a2.5 2.5 0 0 1-2.6 4.9M12 14v3m-3.5 3h7M9.5 20l.7-3h3.6l.7 3"/>',
  lock: '<rect x=5 y=10.5 width=14 height=9.5 rx=2/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2"/>',
  gamepad: '<rect x=2.5 y=7 width=19 height=10.5 rx=5.25/><path d="M7.5 10.8v3.4M5.8 12.5h3.4"/><circle cx=15.8 cy=11 r=.9 class=f/><circle cx=18.2 cy=13.6 r=.9 class=f/>',
  image: '<rect x=3 y=5 width=18 height=14 rx=2.5/><circle cx=9 cy=10 r=1.8/><path d="m4 17 5-4.5 3.5 3L16 12l4 3.6"/>',
  trash: '<path d="M4 6.5h16M9.5 6.5v-2h5v2m-7.6 0 1 13h8.2l1-13M10 10.5v5.5m4-5.5v5.5"/>',
  back: '<path d="M19 12H5.5m5.7-6.5L4.8 12l6.4 6.5"/>',
  warn: '<path d="M12 4 2.8 20h18.4L12 4Zm0 6v4.5m0 2.8v.2"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8A2 2 0 0 1 21 9.5v8A2 2 0 0 1 19 19.5H5A2 2 0 0 1 3 17.5v-10Z"/>',
  clock: '<circle cx=12 cy=12 r=8.5/><path d="M12 7.5V12l3 2"/>',
  library: '<rect x=3.5 y=4 width=4.5 height=16 rx=1/><rect x=9.5 y=4 width=4.5 height=16 rx=1/><path d="m15.8 5.2 4.3 1.2-3.9 14.8-4.3-1.2"/>',
  store: '<path d="M4 8.5 5.6 4h12.8L20 8.5M4 8.5h16M4 8.5V19a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19V8.5M9 12.5a3 3 0 0 0 6 0"/>',
  sliders: '<path d="M4 7h9m4 0h3M4 12h3m4 0h9M4 17h11m4 0h1"/><circle cx=15 cy=7 r=2.2/><circle cx=9 cy=12 r=2.2/><circle cx=17 cy=17 r=2.2/>',
  search: '<circle cx=11 cy=11 r=7/><path d="m20.5 20.5-4.6-4.6"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7M20 3.8V8h-4.2"/>',
};
const ico = (name, cls = '') => `<svg class="p${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden=true>${ICON_PATHS[name] || ''}</svg>`;
// Barra lateral e ícones do HTML estático nascem daqui (sem SVG duplicado).
$('aQ').innerHTML = [['recent', 'clock', 'Recentes'], ['library', 'library', 'Biblioteca'],
  ['favorite', 'star', 'Favoritos'], ['achievements', 'trophy', 'Conquistas'],
  ['store', 'store', 'Loja']].map(([t, i, label], n) =>
  `<button data-tab="${t}"${n ? '' : ' class=y'}>${ico(i)}${label}</button>`).join('');
$('bs').innerHTML = `${ico('sliders')}Configurações`;
qa('[data-h]').forEach(el => { el.outerHTML = ico(el.dataset.h, el.className); });
const SRC = { steam: 'Steam', epic: 'Epic', gog: 'GOG', manual: 'Fora das lojas', scan: 'Fora das lojas' };
const sourceName = s => SRC[s] || s;
const isInstalled = g => g.installed !== false; // legado sem o campo = instalado
// Jogo adquirido (marcado na Loja) ou manual: pode não estar instalado
// e ganha Jogar quando o usuário informa o caminho do executável.
const gamePath = g => g?.path || g?.exePath || g?.gamePath || g?.executable || g?.installPath || '';
const isOwnedGame = g => Boolean(g?.owned || g?.acquired ||
  ['gog', 'catalog', 'owned'].includes(g?.source));
const needsPath = g => !isInstalled(g) && !gamePath(g) &&
  (isOwnedGame(g) || g?.source === 'manual' || g?.source === 'scan');
const canPlay = g => isInstalled(g) || Boolean(gamePath(g));
// Nome em exibição: com namePending o backend manda provisório legível
// (pasta/executável ou 'Buscando nome…'); número cru (appid) NUNCA vira nome.
const isRawNumericName = n => /^\d{3,}$/.test(String(n || '').trim());
function displayName(g) {
  const n = String(g?.name || '').trim();
  return n && !isRawNumericName(n) ? n : 'Buscando nome…';
}
const pendingHtml = g => g?.namePending
  ? '<span class=J>buscando nome</span>' : '';
const nameHtml = g => esc(displayName(g)) + pendingHtml(g);
// Conquistas no contrato do main: achievementsSummary {unlocked,total}
// (total null = desconhecido, nunca inventar denominador) e
// achievements {unlocked,total,list:[{name,description,achieved,
// unlockTime,icon,iconGray}],error}. Erro sem lista = sem dados; o
// motivo aparece via achError, não como "jogo sem conquistas".
// Formato estendido do fetchAchievements (v0.5.2): {achievements:[{name,
// description,icon,iconLocked,unlocked,unlockedAt,hidden,set}],total,
// unlocked,sets:[{name,total,unlocked}]|null,error}. Guardado por jogo e
// mesclado aqui; o formato antigo do estado continua valendo.
const achCache = {};
const normAch = x => ({
  name: x.name, description: x.description, icon: x.icon,
  iconGray: x.iconGray || x.iconLocked || '',
  achieved: Boolean(x.achieved ?? x.unlocked),
  unlockTime: x.unlockTime ?? x.unlockedAt ?? null,
  hidden: Boolean(x.hidden), set: x.set || x.setName || '',
});
function achData(g) {
  const cached = achCache[g.id];
  const raw = cached || g.achievements || {};
  const a = Array.isArray(raw) ? { list: raw } : raw;
  const s = g.achievementsSummary;
  const srcList = Array.isArray(a.list) ? a.list
    : Array.isArray(a.achievements) ? a.achievements : [];
  const list = srcList.map(normAch);
  const pickSets = v => Array.isArray(v) ? v.filter(x => x?.name) : null;
  const sets = pickSets(a.sets) || pickSets(g.achievementsSets);
  if (a.error && !list.length && !s) return null;
  let unlocked = a.unlocked ?? s?.unlocked ?? null;
  if (list.length) {
    unlocked = Math.max(unlocked || 0, list.filter(x => x.achieved).length);
  }
  let total = a.total ?? s?.total ?? null;
  const knownZero = total === 0 && !a.error && !list.length;
  if (!total) total = null;
  if (total && list.length > total) total = list.length;
  if (total && unlocked > total) unlocked = total;
  if (unlocked == null && !total && !list.length && !knownZero) return null;
  return { unlocked: Math.max(0, unlocked || 0), total, list, knownZero, sets };
}
const achCountText = d => !d ? ''
  : d.total ? `${d.unlocked}/${d.total}`
  : `${d.unlocked} desbloqueada${d.unlocked === 1 ? '' : 's'}`;
// Motivo exato (pt-BR) de conquistas indisponíveis vindo do main.
const achError = g => (g.achievementsError || achCache[g.id]?.error || '').trim?.() || null;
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
  return h < 1 ? `${Math.round(sec / 60)} min` : `${h < 10 ? dec(h) : h.toFixed(0)} h`;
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
  const pos = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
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
const D2 = { day: '2-digit', month: '2-digit' };
const fmtSessionWhen = ms => !ms ? '' : new Date(ms).toLocaleString('pt-BR',
  { ...D2, year: 'numeric', hour: '2-digit', minute: '2-digit' });
// ---- Ponte com o backend: métodos nomeados do preload.
const callApi = (name, ...args) => api[name](...args);
async function syncState(res) {
  if (res?.games) state = res;
  else if (api?.getState) state = await api.getState();
  lastStateSig = stateSignature(state);
}
async function adopt(res, okMsg) {
  if (res?.error) { toast(res.error); return false; }
  await syncState(res);
  render();
  if (okMsg) toast(okMsg);
  return true;
}
// ---- Toasts
const pop = (t, ms, hideMs) => {
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add('am'));
  return setTimeout(() => { t.classList.remove('am'); setTimeout(() => t.hidden = true, hideMs); }, ms);
};
let toastTimer = null;
function toast(msg) {
  const t = $('G'); t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = pop(t, 4200, 380);
}
let achTimer = null;
function achievementToast(d = {}) {
  const t = $('ae');
  t.innerHTML = `${d.icon ? `<img src="${esc(d.icon)}" alt>` : `<span class=cf>${ico('trophy')}</span>`}<div><div class=dq>Conquista desbloqueada</div><div class=dy>${esc(d.achievementName || d.name || 'Nova conquista')}</div>${d.gameName && !isRawNumericName(d.gameName) ? `<div class=du>${esc(d.gameName)}</div>` : ''}</div>`;
  clearTimeout(achTimer);
  achTimer = pop(t, 6500, 500);
}
function currentList() {
  if (tab === 'achievements' || tab === 'store') return { games: [], recentFallback: false };
  const q = $('q').value.trim().toLowerCase();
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
  const hash = hashHue(name);
  const initials = name.split(/[\s:–-]+/).filter(Boolean).slice(0, 2)
    .map(w => w[0].toUpperCase()).join('') || '?';
  return `<div class=u style="background:radial-gradient(circle at 28% 16%,hsl(${hash} 88% 64% / .55),transparent 62%),radial-gradient(circle at 88% 92%,hsl(${(hash + 70) % 360} 80% 55% / .35),transparent 55%),linear-gradient(165deg,hsl(${hash} 58% 32%),hsl(${(hash + 40) % 360} 62% 14%) 72%,#0d1026)"><span class=au aria-hidden=true>${esc(initials)}</span><span class=bj>${esc(name)}</span></div>`;
}
const artChains = new Map(); // src -> próximas candidatas (fallback sem JSON no DOM)
function artImg(urls, name, extra) {
  artChains.set(urls[0], urls.slice(1));
  return `<img src="${esc(urls[0])}" data-l="${esc(name)}" alt ${extra}>`;
}
function artHtml(g, kind) {
  const urls = artUrls(g, kind);
  if (!urls.length) return placeholderHtml(g);
  return artImg(urls, displayName(g), 'loading=lazy decoding=async');
}
on(document, 'error', e => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG') return;
  // Ícones/logo/DLC sem cadeia de fallback: some sem deixar imagem quebrada
  // (onerror inline seria bloqueado pelo CSP da página).
  if (img.dataset.a) { img.remove(); return; }
  const rest = artChains.get(img.getAttribute('src'));
  if (!rest) return;
  if (rest.length) { artChains.set(rest[0], rest.slice(1)); img.src = rest[0]; }
  else {
    const div = document.createElement('div');
    div.innerHTML = placeholderHtml({ name: img.dataset.l || 'Jogo' });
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
  r.setProperty('--c', pair[0]); r.setProperty('--h', pair[1]);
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
function setBackground(g) {
  setTone(g);
  const urls = g ? [...new Set([...(g.heroCandidates || []), g.hero, g.capsule, g.header, g.cover].filter(Boolean))] : [];
  if (!urls.length) {
    bgUrl = ''; bgToken++;
    qa('.aq').forEach(el => el.classList.remove('a'));
    return;
  }
  if (urls[0] === bgUrl) return;
  const token = ++bgToken;
  const swap = url => {
    if (token !== bgToken) return;
    bgUrl = url; bgLoaded.add(url);
    const next = bgFront === $('dH') ? $('dM') : $('dH');
    next.style.backgroundImage = `url("${url}")`;
    next.classList.add('a'); // só crossfade: banner troca sem mover nada
    if (bgFront && bgFront !== next) bgFront.classList.remove('a');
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
  if (key === lastFiltersKey && $('ap').dataset.built) return;
  lastFiltersKey = key; $('ap').dataset.built = '1';
  const opts = [['steam', 'Steam'], ['epic', 'Epic'], ['gog', 'GOG']]
    .filter(([v]) => present.has(v));
  if (present.has('manual') && present.has('scan')) opts.push(['outside', 'Fora das lojas']);
  else if (present.has('manual')) opts.push(['manual', 'Fora das lojas']);
  else if (present.has('scan')) opts.push(['scan', 'Fora das lojas']);
  if (sourceFilter !== 'all' && !opts.some(([v]) => v === sourceFilter)) sourceFilter = 'all';
  $('ap').style.display = opts.length > 1 ? '' : 'none';
  $('ap').innerHTML = opts.length > 1
    ? [['all', 'Todas'], ...opts].map(([v, label]) =>
        `<button data-k="${v}" class="${sourceFilter === v ? 'y' : ''}">${label}</button>`).join('')
    : '';
  qa('button', $('ap')).forEach(b => b.onclick = () => {
    sourceFilter = b.dataset.k; render();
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
    return err ? `<div class=ah><span class=aX title="${esc(err)}">${ico('trophy')} Conquistas indisponíveis</span></div>` : '';
  }
  if (!a.total) {
    return `<div class=ah><span class=al>${ico('trophy')} ${achCountText(a)}</span></div>`;
  }
  const pct = Math.min(1, a.unlocked / a.total);
  return `<div class=ah>${label ? `<span class=bJ>${ico('trophy')}</span>` : ''} ${barHtml(pct * 100)}<b>${a.unlocked}/${a.total}</b></div>`;
}
function primaryText(g) {
  if (state.activeGameId === g.id) return 'Sessão em andamento…';
  if (canPlay(g)) return 'Jogar';
  return needsPath(g) ? 'Informar caminho do jogo' : 'Instalar';
}
function primaryLabel(g) {
  const t = primaryText(g);
  return `${ico({ Jogar: 'play', Instalar: 'download' }[t] || 'folder')} ${t}`;
}
// Indicador discreto de sessão aberta fora do launcher (só se o estado
// trouxer game.externalSession; campo ausente = nada na tela).
const extBadge = g => g?.externalSession
  ? badgeHtml('<span class=cx></span>jogando fora do launcher') : '';
// Fileira de selos igual no painel dos Recentes e na página do jogo.
const badgesHtml = (g, running) => `<div class=bp>${badgeHtml(sourceName(g.source))} ${isOwnedGame(g) && !isInstalled(g) ? badgeHtml('Adquirido') : ''} ${isInstalled(g) ? '' : badgeHtml('Não instalado', 'bd')} ${g.sizeBytes ? badgeHtml(sizeGb(g)) : ''} ${running ? badgeHtml('<span class=cx></span>em sessão') : ''}${extBadge(g)}</div>`;
const extD = g => g?.externalSession
  ? '<span class=dd title="Jogando fora do launcher"></span>' : '';
// Aviso discreto na Biblioteca enquanto uma conta sincroniza e os jogos
// dela ainda não chegaram (jogo da conta = não instalado ou com horas da conta).
function renderSyncNotice() {
  const el = $('V');
  if (!el) return;
  const acc = state.accounts || {};
  const pending = ['steam', 'epic'].some(p => acc[p]?.syncing &&
    !state.games.some(g => g.source === p &&
      (g.installed === false || g.accountPlaytimeMinutes != null)));
  el.hidden = !(tab === 'library' && pending);
}
function render() {
  renderFilters();
  renderSyncNotice();
  renderSettings();
  qa('#aQ button').forEach(b =>
    b.classList.toggle('y', b.dataset.tab === tab));
  const pageGame = gamePageId
    ? gameById(gamePageId) || null : null;
  if (gamePageId && !pageGame) gamePageId = null;
  document.body.dataset.tab = pageGame ? 'game' : tab;
  $('f').hidden = !pageGame;
  if (pageGame) {
    setBackground(pageGame);
    for (const id of ['ca', 'ao', 'aI', 'aT', 'ay']) $(id).hidden = true;
    renderGamePage(pageGame);
    renderAccounts();
    renderGameFolders();
    prevSelectedId = selectedId;
    return;
  }
  // Seções sem grade de jogos da biblioteca: painel só nos Recentes,
  // grade só em Biblioteca/Favoritos.
  if (tab === 'achievements' || tab === 'store') {
    for (const id of ['ao', 'aI', 'ca']) $(id).hidden = true;
    $('aT').hidden = tab !== 'achievements';
    $('ay').hidden = tab !== 'store';
    if (tab !== prevTab) {
      prevTab = tab;
      if (tab === 'store') setTimeout(() => $('ai')?.focus(), 60);
    }
    if (tab === 'store') renderStore(); else renderAchievementsView();
    renderAccounts();
    renderGameFolders();
    return;
  }
  $('aT').hidden = $('ay').hidden = true;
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
  setBackground(sel);
  $('ca').hidden = state.games.length > 0;
  const isHome = tab === 'recent';
  $('ao').hidden = !isHome;
  $('aI').hidden = isHome;
  prevTab = tab;
  const memberKey = `${tab}|${sourceFilter}|${installedOnly ? 1 : 0}|${sortMode}|${$('q').value}|${list.map(g => g.id).join(',')}`;
  // Cards/ícones não mostram conquistas: mudança só de conquistas não
  // reconstrói fileira/grade (painel e página têm suas próprias chaves).
  const dataKey = memberKey + '|' + list.map(g =>
    `${g.favorite ? 1 : 0}${isInstalled(g) ? 1 : 0}${g.namePending ? 1 : 0}${g.externalSession ? 1 : 0}:${displayName(g)}:${g.cover || ''}:${dlcList(g).length}`).join(',');
  const rebuild = dataKey !== lastDataKey;
  const keepShown = rebuild && memberKey === lastMemberKey ? gridShown : 0;
  lastMemberKey = memberKey; lastDataKey = dataKey;
  if (isHome) renderHome(list, sel, recentFallback, rebuild);
  else renderGrid(list, sel, rebuild, keepShown);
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
  const isRow = container.id === 'D';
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
    for (const [cls, dist] of [['j', 0], ['O', 1], ['bZ', 2]]) {
      el.classList.toggle(cls, d === dist);
    }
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
  on($('D'), 'mouseover', e => {
    const el = cardOf(e);
    if (!fresh(e, el)) return;
    // Vizinho deslizando p/ baixo do cursor PARADO não rouba a seleção:
    // só seleciona se o mouse se moveu de verdade desde o último hover.
    if (Math.hypot(e.clientX - hoverSelectPos.x, e.clientY - hoverSelectPos.y) < 6) return;
    hoverSelectPos = { x: e.clientX, y: e.clientY };
    select(el.dataset.id, false);
  });
  on($('k'), 'mouseover', e => {
    const el = cardOf(e);
    if (!fresh(e, el)) return;
    const g = gameById(el.dataset.id);
    if (g) setBackground(g); // hover na grade: só fundo/tom, sem re-render
  });
  for (const c of [$('D'), $('k')]) {
    on(c, 'click', e => {
      const el = cardOf(e);
      if (el) openGamePage(el.dataset.id);
    });
    on(c, 'contextmenu', e => {
      const el = cardOf(e);
      if (!el) return;
      e.preventDefault();
      select(el.dataset.id, false);
      openContextMenu(el.dataset.id, e.clientX, e.clientY);
    });
  }
}
function renderHome(list, sel, recentFallback, rebuild) {
  $('at').hidden = !(recentFallback && list.length);
  if (rebuild) {
    $('D').innerHTML = list.map(g => `<article ${cardAttrs(g, 'B')}>${artHtml(g, 'tile')}${cardBadges(g)}</article>`).join('') || '<p class=bM>Nenhum jogo por aqui ainda.</p>';
  }
  paintSelection($('D'));
  const hero = $('R');
  if (!sel) { hero.innerHTML = ''; lastHeroKey = ''; renderDetail(null); return; }
  const heroKey = keyOf(sel.id, displayName(sel), sel.namePending ? 1 : 0, sel.logo || '', sel.favorite ? 1 : 0,
    isInstalled(sel) ? 1 : 0, sel.playtimeSeconds || 0, sel.accountPlaytimeMinutes ?? '',
    sel.sizeBytes || 0, str(sel.lastSession || null),
    dlcList(sel).length,
    state.activeGameId || '');
  if (heroKey === lastHeroKey) { renderDetail(sel); return; }
  lastHeroKey = heroKey;
  const accHours = fmtMinutes(sel.accountPlaytimeMinutes);
  hero.innerHTML = `${sel.logo ? `<img class=aR src="${esc(sel.logo)}" alt data-a=1>` : ''}<h2>${nameHtml(sel)}</h2><p class=cY>${sourceName(sel.source)}${isInstalled(sel) ? '' : ' · não instalado'}${sel.sizeBytes ? ` · ${sizeGb(sel)}` : ''} · ${fmtHours(sel.playtimeSeconds)} pelo launcher${accHours ? ` · ${accHours} na conta ${sourceName(sel.source)}` : ''}${sessionSummary(sel)?.fps ? ` · última sessão ${sessionSummary(sel).fps.avg} FPS` : ''}</p><div class=br><button class=o id=cp>${primaryLabel(sel)}</button><button id=cH>${favLabel(sel)}</button></div>`;
  click('cp', () => primaryAction(sel.id));
  click('cH', () => toggleFav(sel.id));
  renderDetail(sel);
}
// Grade preguiçosa: 48 cards por vez via IntersectionObserver — 166+
// jogos não viram 166 imagens de uma vez. Capas loading=lazy/async.
const GRID_PAGE = 48;
let gridList = [], gridShown = 0;
function gridCardHtml(g) {
  const acc = fmtMinutes(g.accountPlaytimeMinutes), dlcs = dlcList(g).length;
  return `<article ${cardAttrs(g, 'A')}><div class=m>${artHtml(g, 'cover')}${cardBadges(g)}</div><div class=ad><div class=i>${nameHtml(g)}</div><div class=dB>${sourceName(g.source)} · ${isInstalled(g) ? fmtHours(g.playtimeSeconds) : 'não instalado'}${acc ? ` · ${acc} na conta` : ''}${dlcs ? ` · +${dlcs} DLC${dlcs > 1 ? 's' : ''}` : ''}</div></div></article>`;
}
const gridObserver = new IntersectionObserver(entries => {
  if (entries.some(e => e.isIntersecting)) appendGridCards();
}, { root: $('k'), rootMargin: '700px' });
function appendGridCards(count = GRID_PAGE) {
  const grid = $('k');
  q('.bm', grid)?.remove();
  const next = gridList.slice(gridShown, gridShown + count);
  if (next.length) {
    grid.insertAdjacentHTML('beforeend',
      next.map(gridCardHtml).join(''));
  }
  gridShown += next.length;
  if (gridShown < gridList.length) {
    const sentinel = document.createElement('div');
    sentinel.className = 'bm';
    grid.appendChild(sentinel);
    gridObserver.observe(sentinel);
  }
  paintSelection(grid);
}
function renderGrid(list, sel, rebuild, keepShown = 0) {
  gridList = list;
  if (rebuild) {
    gridObserver.disconnect();
    $('k').innerHTML = list.length ? ''
      : `<p class=bM>${tab === 'favorite' ? 'Sem favoritos — aperte F p/ favoritar.' : 'Nenhum jogo encontrado com esse filtro.'}</p>`;
    gridShown = 0;
    // Rebuild por mudança de dado (favorito/capa) mantém quantos cards
    // já estavam na tela p/ a rolagem não pular p/ o começo.
    appendGridCards(Math.max(GRID_PAGE, keepShown));
  } else {
    paintSelection($('k'));
  }
  renderContinue();
  $('bX').textContent =
    `${tab === 'favorite' ? 'Favoritos' : 'Biblioteca'} · ${pl(list.length, 'jogo')}`;
}
// "Continuar jogando": SÓ o último jogo jogado (state.lastPlayedId do
// backend; sem ele, deriva da sessão/LastPlayed mais recente). Sem
// nenhum jogo jogado, o card simplesmente não aparece.
function lastPlayedGame() {
  const byId = state.lastPlayedId &&
    state.games.find(g => g.id === state.lastPlayedId && !isDlc(g));
  if (byId) return byId;
  return state.games.filter(g => !isDlc(g) && lastPlayedMs(g) > 0)
    .sort((a, b) => lastPlayedMs(b) - lastPlayedMs(a))[0] || null;
}
let lastContinueKey = '';
function renderContinue() {
  const el = $('z');
  const g = tab === 'library' && !$('q').value.trim() ? lastPlayedGame() : null;
  if (!g) { el.hidden = true; lastContinueKey = ''; return; }
  const urls = artUrls(g, 'hero');
  const key = keyOf(g.id, displayName(g), g.namePending ? 1 : 0, isInstalled(g) ? 1 : 0,
    urls[0] || '', g.playtimeSeconds || 0, g.accountPlaytimeMinutes ?? '',
    lastPlayedMs(g), state.activeGameId || '');
  el.hidden = false;
  if (key === lastContinueKey) return;
  lastContinueKey = key;
  const totalSec = (g.playtimeSeconds || 0) + (g.accountPlaytimeMinutes || 0) * 60;
  const when = fmtLastPlayed(g);
  el.innerHTML = `${urls.length ? artImg(urls, displayName(g), 'class=df decoding=async') : ''}<div class=do></div><div class=ci><span class=dt>Continuar jogando</span><h2>${nameHtml(g)}</h2><p class=dw>${totalSec ? `${fmtHours(totalSec)} jogadas · ` : ''}${when ? `última vez em ${when} · ` : ''}${sourceName(g.source)}${isInstalled(g) ? '' : ' · não instalado'}</p><div class=aP><button class=o id=cL>${primaryLabel(g)}</button><button id=cm>Detalhes</button></div></div>`;
  click('cL', () => primaryAction(g.id));
  click('cm', () => openGamePage(g.id));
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
  $('bK').textContent = rows.length
    ? `${totU}${totT ? ` de ${totT}` : ''} conquistas em ${pl(rows.length, 'jogo')}. Clique num jogo p/ ver todas.`
    : 'Sem conquistas ainda. Jogue pelo launcher.';
  rows.sort((a, b) =>
    (b.d.total ? b.d.unlocked / b.d.total : 0) - (a.d.total ? a.d.unlocked / a.d.total : 0) ||
    b.d.unlocked - a.d.unlocked);
  $('aC').innerHTML = rows.map(({ g, d }) => `<button class=E data-f="${esc(g.id)}"><span class=m>${artHtml(g, 'cover')}</span><span class=bO><b>${nameHtml(g)}</b>${achBarHtml(g, true, false) || `<span class=al>${ico('trophy')} ${achCountText(d)}</span>`}</span></button>`).join('');
  qa('[data-f]', $('aC')).forEach(b =>
    b.onclick = () => openGamePage(b.dataset.f));
}
// ---- Loja (catálogo Steam/Epic/GOG) ----
// searchCatalog(query) -> {results:[{id,source,name,cover,hero,price:
// {formatted,initial,discountPercent}|null,onSale,url,owned,gameId?}],
// errors}. Preço só aparece quando a fonte traz; sem preço, sem preço.
let store = { q: '', loading: false, results: [], errors: [], searched: false, error: '', busyId: '' };
let storeTimer = null, storeToken = 0, lastStoreKey = '';
const storeOwned = r => Boolean(r.owned ||
  (r.gameId && state.games.some(g => g.id === r.gameId)));
function priceHtml(r) {
  const p = r.price;
  if (!p?.formatted) return '';
  const off = Number(p.discountPercent) > 0
    ? `<span class=cy>-${Math.round(p.discountPercent)}%</span>` : '';
  const init = p.initialFormatted ? `<s>${esc(p.initialFormatted)}</s>` : '';
  return `<div class=l>${off}${init}<b>${esc(p.formatted)}</b></div>`;
}
const ownBtnHtml = (r, attr) => {
  const owned = storeOwned(r);
  return `<button class="${owned ? '' : 'o'} da" ${attr} ${owned || store.busyId === r.id ? 'disabled' : ''}>${owned ? 'Na biblioteca'
      : store.busyId === r.id ? 'Marcando…' : 'Marcar como adquirido'}</button>`;
};
function renderStore() {
  const key = str([store.loading, store.searched, store.error,
    store.errors, store.busyId,
    store.results.map(r => `${r.id}:${storeOwned(r) ? 1 : 0}:${r.price?.formatted || ''}`)]);
  if (key === lastStoreKey) return;
  lastStoreKey = key;
  $('bt').innerHTML = (store.loading
    ? '<span class=aS>Buscando na Steam, Epic e GOG…</span>'
    : store.error ? ''
    : !store.searched
      ? 'Pesquise p/ ver preços e marcar como adquirido.'
      : store.results.length
        ? `${pl(store.results.length, 'resultado')} para “${esc(store.q)}”.`
        : `Nenhum jogo encontrado para “${esc(store.q)}” nas lojas.`)
    + (store.loading ? '' : [store.error, ...store.errors].filter(Boolean)
      .map(e => `<span class=dD>${ico('warn')} ${esc(e)}</span>`).join(''));
  $('aN').innerHTML = store.results.map((r, i) => `<article class="A bI" data-e="${i}" title="${esc(r.name)}"><div class=m>${artHtml({ name: r.name, cover: r.cover, hero: r.hero }, 'cover')}</div><div class=ad><div class=i>${esc(r.name)}</div><div class=dB>${esc(sourceName(r.source))}</div>${priceHtml(r)}${ownBtnHtml(r, 'data-j=1')}</div></article>`).join('');
  qa('[data-e]', $('aN')).forEach(card => {
    const r = store.results[card.dataset.e];
    card.onmouseenter = () => setBackground(
      { id: `store:${r.id}`, name: r.name, source: r.source, hero: r.hero, cover: r.cover });
    card.onclick = () => r.gameId && state.games.some(g => g.id === r.gameId)
      ? openGamePage(r.gameId) : storeDetailModal(r);
    q('[data-j]', card).onclick = e => {
      e.stopPropagation(); markOwnedAction(r);
    };
  });
}
function storeDetailModal(r) {
  const owned = storeOwned(r);
  const price = r.price?.formatted
    ? `${r.price.formatted}${Number(r.price.discountPercent) > 0 ? ` (-${Math.round(r.price.discountPercent)}%)` : ''}`
    : 'Preço não informado pela loja.';
  openConfirm({
    title: r.name,
    text: `${sourceName(r.source)} · ${price}${r.url ? `\n${r.url}` : ''}`,
    okLabel: owned ? (r.gameId ? 'Abrir na biblioteca' : 'Na biblioteca') : 'Marcar como adquirido',
    game: { name: r.name, cover: r.cover, hero: r.hero },
    onOk: () => owned ? (r.gameId && openGamePage(r.gameId)) : markOwnedAction(r),
  });
}
const setStore = patch => { Object.assign(store, patch); lastStoreKey = ''; renderStore(); };
async function searchStore(q) {
  store.q = q.trim();
  const token = ++storeToken;
  if (store.q.length < 2) {
    setStore({ results: [], errors: [], searched: false, loading: false, error: '' });
    return;
  }
  if (!api?.searchCatalog) {
    setStore({ loading: false, searched: true, results: [], errors: [],
      error: 'Busca na loja indisponível nesta versão.' });
    return;
  }
  setStore({ loading: true, error: '' });
  try {
    const res = await callApi('searchCatalog', store.q);
    if (token !== storeToken) return; // busca mais nova já assumiu
    store.results = Array.isArray(res?.results) ? res.results : [];
    store.errors = (Array.isArray(res?.errors) ? res.errors : [])
      .map(e => typeof e === 'string' ? e : (e?.message || e?.error || '')).filter(Boolean);
    store.error = res?.error || '';
    store.searched = true;
  } catch (e) {
    if (token !== storeToken) return;
    Object.assign(store, { results: [], errors: [], searched: true,
      error: e.message || naoFoi('buscar no catálogo', ' agora') });
  }
  setStore({ loading: false });
}
async function markOwnedAction(r) {
  if (!r) return;
  if (!api?.markOwned) {
    toast('Marcar como adquirido indisponível.');
    return;
  }
  setStore({ busyId: r.id });
  try {
    const res = await callApi('markOwned', r);
    if (res?.error) throw new Error(res.error);
    await syncState(res);
    const gid = res?.gameId || res?.game?.id || r.gameId ||
      state.games.find(g => g.owned && g.name === r.name)?.id;
    r.owned = true;
    if (gid) r.gameId = gid;
    lastDataKey = ''; // biblioteca reconstrói com o jogo novo
    toast(`“${r.name}” entrou na biblioteca como adquirido.`);
  } catch (e) { fail(e, 'marcar como adquirido'); }
  setStore({ busyId: '' });
}
// ---- Detalhes do jogo (página estilo Steam) ----
// fetchGameDetails(gameId) -> {details:{name,shortDescription,description,
// developers,publishers,releaseDate,genres,screenshots:[],sizeBytes,
// requirements:{minimum,recommended}}|null, pc:{cpu,gpu,ramGB,freeGB}|null,
// evaluation:{vd,checks:[{label,need,have,status}]}|null, error?}
const detailsCache = {};
let detailsVersion = 0, gpShot = 0;
const fmtBytes = n => !n || n <= 0 ? ''
  : n >= 1e9 ? `${dec(n / 1e9)} GB`
  : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
// Descrição/requisitos podem vir com HTML da loja: vira texto com
// parágrafos, nunca HTML cru na tela.
function stripHtml(t) {
  if (!t) return '';
  const ta = document.createElement('textarea');
  ta.innerHTML = String(t)
    .replace(/<\/(p|li|div|h\d)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return ta.value.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
const parasHtml = t => stripHtml(t).split('\n').filter(Boolean)
  .map(p => `<p>${esc(p)}`).join('');
const asList = v => Array.isArray(v) ? v.filter(Boolean).join(', ') : (v || '');
async function fetchDetailsOnOpen(id) {
  const entry = detailsCache[id];
  if (entry?.loading || entry?.data) return;
  const bump = () => { detailsVersion++; if (gamePageId === id) { lastGamePageKey = ''; render(); } };
  if (!api?.fetchGameDetails) {
    detailsCache[id] = { error: 'Detalhes da loja indisponíveis.' };
    bump();
    return;
  }
  detailsCache[id] = { loading: true }; bump();
  try {
    const res = await callApi('fetchGameDetails', id);
    detailsCache[id] = res?.error && !res.details && !res.evaluation
      ? { error: res.error }
      : { data: res || {}, error: res?.error || '' };
  } catch (e) {
    detailsCache[id] = { error: e.message || naoFoi('buscar os detalhes', ' agora') };
  }
  bump();
}
function reqHtml(title, req) {
  if (!req) return '';
  let body = '';
  if (typeof req === 'object') {
    const labels = { os: 'Sistema', processor: 'Processador', cpu: 'Processador',
      memory: 'Memória', ram: 'Memória', graphics: 'Placa de vídeo', gpu: 'Placa de vídeo',
      storage: 'Armazenamento', directx: 'DirectX', notes: 'Observações' };
    body = Object.entries(req).filter(([, v]) => v)
      .map(([k, v]) => rowHtml(esc(labels[k.toLowerCase()] || k), esc(stripHtml(v)))).join('');
  } else body = `<div class=dQ>${parasHtml(req)}</div>`;
  return body ? `<div class=dL><h4>${title}</h4>${body}</div>` : '';
}
function evaluationHtml(ev, pc) {
  if (!ev && !pc) return '';
  const v = String(ev?.verdict || '').toLowerCase();
  const label = /não|nao|\bno\b|fail/.test(v) ? 'Não deve rodar'
    : /talvez|maybe|parcial/.test(v) ? 'Talvez rode'
    : /roda|yes|ok|atende/.test(v) ? 'Roda no seu PC'
    : 'Sem dados suficientes';
  const st = x => x === true || /^(ok|pass|yes|atende|true)$/.test(x)
    ? ['OK', ico('check')]
    : x === false || /^(fail|no|não|nao|false)$/.test(x)
      ? ['Não atende', ico('x')] : ['Sem dados', '?'];
  const pcLine = pc ? [pc.cpu, pc.gpu, pc.ramGB && `${pc.ramGB} GB de RAM`,
    pc.freeGB && `${pc.freeGB} GB livres`].filter(Boolean).join(' · ') : '';
  return boxHtml('Roda no seu PC?', `<p class=vd>${label}</p>${pcLine ? `<p class="F N">Seu PC: ${esc(pcLine)}</p>` : ''} ${(ev?.checks || []).filter(c => c?.label).map(c => {
      const [sl, si] = st(typeof c.status === 'string' ? c.status.toLowerCase() : c.status);
      return `<div class=dJ><span class=dh>${si}</span><span class=dN><b>${esc(c.label)}</b><span class="F N">precisa: ${esc(c.need || '—')} · você tem: ${esc(c.have || '—')}</span></span><span class=cz>${sl}</span></div>`;
    }).join('')}`);
}
function detailsMetaHtml(g) {
  const det = detailsCache[g.id]?.data?.details;
  if (!det) return '';
  let release = det.releaseDate || '';
  const rd = release && new Date(release);
  if (rd && !isNaN(rd) && /\d{4}-\d{2}-\d{2}/.test(release)) {
    release = rd.toLocaleDateString('pt-BR');
  }
  const rows = [['Desenvolvedora', asList(det.developers)],
    ['Publicadora', asList(det.publishers)], ['Lançamento', release],
    ['Gêneros', asList(det.genres)],
    ['Tamanho para instalar', fmtBytes(det.sizeBytes || (!isInstalled(g) && g.sizeBytes))]]
    .filter(([, v]) => v);
  return rows.length ? boxHtml('Detalhes',
    rows.map(([k, v]) => rowHtml(k, esc(v))).join('')) : '';
}
function detailsHtml(g) {
  const c = detailsCache[g.id];
  if (!c) return '';
  if (c.loading) return boxHtml('Sobre o jogo', '<p class=F><span class=aS>Carregando detalhes…</span></p>');
  const det = c.data?.details;
  const ev = evaluationHtml(c.data?.evaluation, c.data?.pc);
  if (!det && !ev) {
    return boxHtml('Sobre o jogo', `<p class=F>${esc(c.error || 'Detalhes não encontrados para este jogo.')}</p>${c.error ? '<button id=bP>Tentar de novo</button>' : ''}`);
  }
  const shots = (Array.isArray(det?.screenshots) ? det.screenshots : [])
    .map(x => typeof x === 'string' ? x : (x?.full || x?.url || x?.thumbnail || x?.path || ''))
    .filter(Boolean);
  const longDesc = det?.description && stripHtml(det.description) !== stripHtml(det.shortDescription || '')
    ? parasHtml(det.description) : '';
  const reqs = reqHtml('Mínimos', det?.requirements?.minimum) +
    reqHtml('Recomendados', det?.requirements?.recommended);
  return `${longDesc ? boxHtml('Sobre o jogo', `<div class=x>${longDesc}</div>`) : ''} ${c.error ? `<p class=bk>${ico('warn')} ${esc(c.error)}</p>` : ''} ${shots.length ? boxHtml('Imagens', `<img id=cC class=dO src="${esc(shots[Math.min(gpShot, shots.length - 1)])}" alt data-a=1><div class=di>${shots.map((u, i) =>
        `<button data-i="${i}" class="${i === gpShot ? 'y' : ''}" aria-label="Imagem ${i + 1}">${imgHtml(u)}</button>`).join('')}</div>`) : ''} ${ev} ${reqs ? boxHtml('Requisitos', `<div class=dF>${reqs}</div>`) : ''}`;
}
// Configurações de comportamento (item 10): lê de state.settings com os
// padrões combinados e salva via launcher.saveSettings existente.
const SETTING_FIELDS = [
  ['s1', 'minimizeOnLaunch', true, 'Minimizar ao abrir um jogo',
    'Sai da frente quando o jogo abre.'],
  ['s2', 'closeToTray', false, 'Fechar para a bandeja',
    'Fechar a janela mantém na bandeja.'],
  ['s3', 'openAtLogin', false, 'Abrir junto com o Windows',
    'Inicia sozinho ao entrar no Windows.'],
  ['s4', 'watchExternalGames', false, 'Detectar jogos abertos fora do launcher',
    'Sessão e tempo contados p/ jogo aberto por fora.'],
];
$('dr').innerHTML = SETTING_FIELDS.map(([id, , , title, desc]) => `<div class=bL><div class=dm><strong>${title}</strong><span class="F N">${desc}</span></div><label class=ac><input type=checkbox id="${id}"><span class=aZ></span></label></div>`).join('');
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
    else if (api?.getState) state = await api.getState();
    // Se o estado devolvido ainda não ecoa a chave, mantém o valor local
    // p/ o interruptor não brigar com o usuário.
    if (state.settings?.[key] === undefined) {
      state.settings = { ...(state.settings || {}), [key]: value };
    }
    lastStateSig = stateSignature(state);
    lastSettingsKey = ''; renderSettings();
    toast('Configuração salva.');
  } catch (e) {
    fail(e, 'salvar a configuração');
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
    : 'Medir FPS exige administrador. Sem isso, tempo e conquistas seguem contando.';
  return `<section class=bc><h3>${ico('warn')} Permissão para medir FPS</h3><p>${esc(msg)}</p><button class=o data-d>Permitir medição de FPS</button></section>`;
}
async function requestFpsElevation(btn) {
  btn.disabled = true; btn.textContent = 'Pedindo permissão…';
  try {
    const res = await callApi('requestFpsElevation');
    if (res?.error) throw new Error(res.error);
    await adopt(res, 'Permissão concedida; FPS será medido.');
  } catch (e) {
    fail(e, 'pedir a permissão', ' agora');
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
    text: 'Sai da biblioteca e não volta ao atualizar.',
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
  selectedId = id; selectionExplicit = true; selectionByTab[tab] = id;
  render();
  if (scroll && tab !== 'recent') {
    // Nos Recentes quem traz o selecionado p/ a área visível é a âncora
    // de paintSelection (scrollIntoView brigaria com a animação).
    const el = q(`[data-id="${CSS.escape(id)}"]`);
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
    stats.push(statHtml(s.fps.avg, 'FPS média'));
    if (s.fps.low1) stats.push(statHtml(s.fps.low1, '1% low'));
    if (s.fps.frameMs) stats.push(statHtml(`${s.fps.frameMs.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ms`, 'por quadro'));
  }
  if (fmtDuration(s.durationSec)) {
    stats.push(statHtml(fmtDuration(s.durationSec), 'tempo da sessão'));
  }
  const meta = [];
  if (s.startedMs) meta.push(fmtSessionWhen(s.startedMs));
  if (s.fps?.samples) meta.push(`${Math.round(s.fps.samples).toLocaleString('pt-BR')} quadros medidos`);
  if (s.stutterCount != null) meta.push(`${pl(s.stutterCount, 'travadinha')} detectada${s.stutterCount === 1 ? '' : 's'}`);
  // Conquistas da sessão: lista real quando houve; texto curto quando o
  // jogo tem conquistas e nenhuma caiu; silêncio quando o jogo não tem
  // conquistas (ou não se sabe) — nunca seção vazia.
  let achPart = '';
  if (Array.isArray(s.achievementsUnlocked)) {
    if (s.achievementsUnlocked.length) {
      achPart = `<p class=bC>Conquistas nesta sessão</p><div>${s.achievementsUnlocked.map(x =>
        achItemHtml({ name: x.name, icon: x.icon, achieved: true, unlockTime: x.unlockedAt }, false, '')).join('')}</div>`;
    } else {
      const d = achData(g);
      if (d && !d.knownZero && (d.total > 0 || d.list.length)) {
        achPart = '<p class="F N">Nenhuma conquista desbloqueada nesta sessão.</p>';
      }
    }
  }
  return `${stats.length ? `<div class="av bl">${stats.join('')}</div>` : ''} ${!s.fps ? `<p><strong>Medição de FPS indisponível</strong> nesta sessão.</p>${s.fpsReason ? `<p class=F>${esc(s.fpsReason)}</p>` : ''}` : ''} ${meta.length ? `<p class="F N">${meta.join(' · ')}</p>` : ''} ${achPart} ${s.tips.length ? `<ul class=cr>${s.tips.map(t => `<li>${esc(t)}`).join('')}</ul>` : ''}`;
}
// Stat "última sessão" das fileiras de stats: FPS média quando medida,
// senão o tempo da sessão; sem sessão pelo launcher, nem o stat aparece.
function lastSessionStatHtml(g) {
  const s = sessionSummary(g);
  if (!s) return '';
  if (s.fps) return statHtml(`${s.fps.avg} FPS`, 'última sessão');
  if (fmtDuration(s.durationSec)) {
    return statHtml(fmtDuration(s.durationSec), 'última sessão');
  }
  return '';
}
// Seção completa (painel dos Recentes e página do jogo); vazia quando o
// jogo nunca foi jogado pelo launcher.
function sessionSectionHtml(g) {
  if (!sessionSummary(g)) return '';
  return boxHtml('Resumo da última sessão', sessionSummaryHtml(g));
}
// Resposta do fetchAchievements: estado completo (formato antigo) ou o
// formato estendido {achievements,total,unlocked,sets,error} guardado no
// achCache. Devolve true se algo chegou.
async function applyAchievementsRes(id, res) {
  if (res?.error && !res?.achievements && !res?.games) return res.error;
  const extended = Array.isArray(res?.achievements) || res?.sets !== undefined;
  if (extended || res?.games) {
    if (extended) achCache[id] = res;
    if (res.games) state = res;
    lastStateSig = stateSignature(state);
    render();
    return res.error || true;
  }
  return (await adopt(res)) ? true : naoFoi('buscar as conquistas', ' agora');
}
const tryFetchAch = async id => {
  try { return await applyAchievementsRes(id, await callApi('fetchAchievements', id)); }
  catch (e) { return e.message || naoFoi('buscar as conquistas', ' agora'); }
};
async function fetchAchievements(id, btn) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Buscando conquistas…'; }
  const r = await tryFetchAch(id);
  const ok = r === true;
  toast(ok ? 'Conquistas atualizadas.' : r);
  if (!ok && btn?.isConnected) { btn.disabled = false; btn.textContent = label; }
  if (ok && gamePageId === id) { lastGamePageKey = ''; render(); }
}
// Busca silenciosa ao abrir a página do jogo: conquistas frescas sem
// toast a cada abertura; erro aparece na própria seção de conquistas.
async function fetchAchievementsOnOpen(id) {
  if (gamePageAchLoadingId === id) return;
  gamePageAchLoadingId = id; gamePageAchError = '';
  lastGamePageKey = '';
  if (gamePageId === id) render();
  const r = await tryFetchAch(id);
  if (r !== true && gamePageId === id) gamePageAchError = r;
  gamePageAchLoadingId = null;
  lastGamePageKey = ''; lastDetailKey = '';
  render();
}
function fmtUnlockTime(v) {
  if (!v) return '';
  const ms = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : new Date(v).getTime();
  if (!ms || isNaN(ms)) return '';
  return new Date(ms).toLocaleDateString('pt-BR', { ...D2, year: 'numeric' });
}
// Item de conquista estilo Steam/Hydra: feita = ícone colorido + data
// (quando houver); não feita = ícone cinza (iconGray, senão o colorido
// dessaturado no CSS). Nome e descrição sempre que a fonte traz.
function achItemHtml(x, full, whenPrefix = 'Desbloqueada em ') {
  const done = Boolean(x.achieved);
  // Oculta e não feita: mascarada de verdade (sem nome, descrição ou ícone reais).
  const masked = x.hidden && !done;
  const icon = masked ? '' : done ? x.icon : (x.iconGray || x.icon);
  const when = done ? fmtUnlockTime(x.unlockTime) : '';
  return `<div class="${full ? 'ab' : 'c'} ${done ? 'h' : 'g'}">${icon ? imgHtml(icon)
      : achFallback(done ? 'trophy' : 'lock')}<div><b>${esc(masked ? 'Conquista oculta' : x.name || 'Conquista')}</b>${masked ? '<p>Continue jogando para descobrir.</p>'
      : x.description ? `<p>${esc(x.description)}</p>` : ''} ${when ? `<p class=aU>${whenPrefix}${when}</p>` : ''}</div></div>`;
}
// Filtro/busca das conquistas na página do jogo (estado só da tela;
// trocar filtro ou digitar re-renderiza só a lista, sem perder o foco).
let achUi = { gameId: null, filter: 'all', q: '' };
const achWhenMs = x => typeof x.unlockTime === 'number'
  ? x.unlockTime : (new Date(x.unlockTime).getTime() || 0);
const sortedAch = d => [...d.list].sort((x, y) =>
  Number(Boolean(y.achieved)) - Number(Boolean(x.achieved)) ||
  achWhenMs(y) - achWhenMs(x) ||
  Number(Boolean(x.hidden)) - Number(Boolean(y.hidden)));
function achListHtml(g) {
  const d = achData(g);
  if (!d?.list?.length) return '';
  const q = achUi.q.trim().toLowerCase();
  const visible = x => {
    if (achUi.filter === 'done' && !x.achieved) return false;
    if (achUi.filter === 'locked' && x.achieved) return false;
    if (!q) return true;
    const masked = x.hidden && !x.achieved;
    return (masked ? 'conquista oculta' : `${x.name || ''} ${x.description || ''}`)
      .toLowerCase().includes(q);
  };
  const shown = sortedAch(d).filter(visible);
  if (!shown.length) return '<p class=F>Nenhuma conquista encontrada com esse filtro.</p>';
  const grid = items => `<div class=cS>${items.map(x => achItemHtml(x, true)).join('')}</div>`;
  const sets = d.sets?.length ? d.sets : null;
  if (!sets) return grid(shown);
  // Conjuntos (base/DLCs) separados, cada um com progresso próprio.
  const bySet = new Map(sets.map(st => [st.name, []]));
  const rest = [];
  for (const x of shown) (bySet.has(x.set) ? bySet.get(x.set) : rest).push(x);
  const head = (name, u, t) => `<div class=bA><b>${esc(name)}</b>${t ? barHtml(Math.min(100, u / t * 100)) + `<span>${u}/${t} · ${Math.round(u / t * 100)}%</span>` : `<span>${u} desbloqueadas</span>`}</div>`;
  let html = sets.map(st => {
    const items = bySet.get(st.name) || [];
    const all = d.list.filter(x => x.set === st.name);
    const u = st.unlocked ?? all.filter(x => x.achieved).length;
    const t = st.total ?? (all.length || null);
    // Sem itens marcados com o conjunto, mostra só o progresso dele.
    return head(st.name, u, t) + (items.length ? grid(items) : '');
  }).join('');
  if (rest.length) {
    html += (sets.some(st => bySet.get(st.name)?.length) ? head('Outras conquistas', rest.filter(x => x.achieved).length, null) : '')
      + grid(rest);
  }
  return html;
}
// Conquistas: completa na página do jogo (full: todas, desbloqueadas e
// bloqueadas com ícone), resumida no painel lateral dos Recentes.
function achievementsHtml(g, btnId = 'dv', { full = false } = {}) {
  const d = achData(g);
  const bar = achBarHtml(g, true, false);
  const btn = `<button id="${btnId}">Atualizar conquistas</button>`;
  // Motivo exato vindo do backend (campo opcional) tem prioridade sobre
  // qualquer texto genérico por fonte; na página, o erro da busca ao
  // abrir também entra aqui.
  const reasonText = achError(g) ||
    (full && gamePageId === g.id ? gamePageAchError : '');
  const reason = reasonText ? `<p class=bk>${ico('warn')} ${esc(reasonText)}</p>` : '';
  const loading = full && gamePageAchLoadingId === g.id;
  if (d?.list?.length) {
    const sorted = sortedAch(d);
    if (full) {
      if (achUi.gameId !== g.id) achUi = { gameId: g.id, filter: 'all', q: '' };
      const pct = d.total ? Math.round(d.unlocked / d.total * 100) : null;
      const fbtn = (v, label) => `<button data-b="${v}" class="${achUi.filter === v ? 'y' : ''}">${label}</button>`;
      // Total desconhecido: sem barra nem percentual inventados.
      return `${reason}${d.total ? `<div class=ah><span class=bJ>${ico('trophy')}</span>${barHtml(pct)}<b>${d.unlocked}/${d.total} · ${pct}%</b></div>` : ''}<div class=an><nav class=be aria-label="Filtrar conquistas">${fbtn('all', 'Todas')}${fbtn('done', 'Feitas')}${fbtn('locked', 'Não feitas')}</nav><input id=az type=search placeholder="Buscar conquista…" aria-label="Buscar conquista" value="${esc(achUi.q)}"></div><div id=bT>${achListHtml(g)}</div><div class=cE>${btn}</div>`;
    }
    const shown = sorted.slice(0, 6);
    return `${reason}${bar}${btn}<div>${shown.map(x => achItemHtml(x, false)).join('')}</div>${sorted.length > shown.length
        ? `<p class="F N">+${sorted.length - shown.length} conquistas — clique no jogo para ver todas na página dele.</p>` : ''}`;
  }
  if (d?.knownZero) return '<p class=F>Este jogo não tem conquistas.</p>';
  if (loading) return `${reason}<p class=F>Buscando conquistas…</p>`;
  if (d) return `${reason}${full && !d.total ? '' : bar}<p class=F>Lista detalhada ainda não chegou — clique em Atualizar conquistas.</p>${btn}`;
  if (reason) return `${reason}${btn}`;
  // Sem conquistas ainda: sempre explica o motivo conforme a fonte.
  let why;
  if (g.source === 'steam') {
    why = state.accounts?.steam?.connected
      ? 'Ainda sem conquistas — clique em Atualizar conquistas.'
      : 'Conecte a Steam nas configurações p/ ver conquistas.';
  } else if (g.source === 'epic') {
    why = 'Conquistas da Epic ficam no overlay dela (Shift+F3).';
  } else {
    why = 'Sem conquistas detectadas nos arquivos locais.';
  }
  return `<p class=F>${why}</p>${btn}`;
}
// DLCs agrupadas no jogo base (só aparece se o backend mandar alguma).
function dlcHtml(g) {
  const dlcs = dlcList(g);
  if (!dlcs.length) return '';
  return boxHtml(`DLCs (${dlcs.length})`, `<ul class=Q>${dlcs.map(d => `<li>${d.art ? imgHtml(d.art, 'dA') : ''}<span class=ds>${esc(d.name)}</span>${d.installed === false ? badgeHtml('não instalada', 'bd')
        : d.installed === true ? badgeHtml('instalada') : ''}`).join('')}</ul>`);
}
// Stat de conquistas: x/y com total real; só "X desbloqueadas" quando
// o total é desconhecido (null); "indisponível" com motivo do backend;
// "—" só quando não há nem resumo nem motivo.
function achStatHtml(g) {
  const d = achData(g);
  if (d?.knownZero) return '<b class=bu>nenhuma</b>';
  if (d?.total) return `<b>${d.unlocked}/${d.total}</b>`;
  if (d) return `<b class=bu>${achCountText(d)}</b>`;
  return achError(g) ? '<b class=bu>indisponível</b>' : '<b>—</b>';
}
// Painel de detalhes: SÓ na home/Recentes.
function renderDetail(g) {
  const d = $('r');
  if (!g) {
    if (lastDetailKey !== 'none') {
      d.innerHTML = '<h2>Recentes</h2><p class=F>Nenhum jogo selecionado.</p>';
      lastDetailKey = 'none';
    }
    return;
  }
  const detailKey = keyOf(g.id, g.favorite ? 1 : 0, isInstalled(g) ? 1 : 0,
    g.playtimeSeconds || 0, g.accountPlaytimeMinutes ?? '', g.sizeBytes || 0,
    str(g.lastSession || null),
    str(g.achievements || null), achError(g) || '',
    g.achievementsSummary?.unlocked ?? '', g.achievementsSummary?.total ?? '',
    dlcList(g).map(d => d.name).join(','), displayName(g), g.namePending ? 1 : 0,
    state.fpsPermission?.needed ? 1 : 0, state.fpsPermission?.message || '',
    state.activeGameId || '', state.accounts?.steam?.connected ? 1 : 0,
    g.externalSession ? 1 : 0, isOwnedGame(g) ? 1 : 0, gamePath(g),
    achCache[g.id]?.achievements?.length || 0);
  if (detailKey === lastDetailKey) return; // hover repetido não reconstrói
  lastDetailKey = detailKey;
  const running = state.activeGameId === g.id;
  const accHours = fmtMinutes(g.accountPlaytimeMinutes);
  d.innerHTML = `<h2>${nameHtml(g)}</h2>${badgesHtml(g, running)}<div class=cu><button class=o id=bY>${primaryLabel(g)}</button><button id=aG aria-label="${g.favorite ? 'Desfavoritar' : 'Favoritar'}" title="${g.favorite ? 'Desfavoritar' : 'Favoritar'}">${ico(g.favorite ? 'starFill' : 'star')}</button></div><div class=av>${statHtml(fmtHours(g.playtimeSeconds), 'tempo pelo launcher')} ${accHours ? statHtml(accHours, `tempo na conta ${sourceName(g.source)}`) : ''} ${lastSessionStatHtml(g)}<div class=e>${achStatHtml(g)}<span>conquistas</span></div></div>${achBarHtml(g, true, false)} ${fpsPermHtml()} ${sessionSectionHtml(g)}${boxHtml('Conquistas', `<div id=dP>${achievementsHtml(g)}</div>`)}${dlcHtml(g)}${boxHtml('', ghostBtn('coverBtn', 'Trocar capa') + (removable(g) ? ghostBtn('removeBtn', 'Remover da biblioteca', 'danger') : ''), 'ct')}`;
  click('bY', () => primaryAction(g.id));
  click('aG', () => toggleFav(g.id));
  click('coverBtn', () => setCover(g.id));
  click('removeBtn', () => removeGame(g));
  click('dv', e => fetchAchievements(g.id, e.currentTarget));
}
async function setGamePathAction(id) {
  if (!api?.setGamePath) {
    toast('Informar caminho indisponível nesta versão.');
    return;
  }
  try {
    const res = await callApi('setGamePath', id);
    if (res?.canceled) return;
    lastGamePageKey = ''; lastDetailKey = ''; lastDataKey = '';
    await adopt(res, 'Caminho salvo. É só jogar.');
  } catch (e) { fail(e, 'salvar o caminho do jogo'); }
}
async function primaryAction(id) {
  const g = gameById(id);
  if (!g) return;
  if (needsPath(g)) return setGamePathAction(id);
  if (!canPlay(g)) return confirmInstall(g);
  try {
    const res = await callApi('launch', id);
    if (await adopt(res)) toast('Abrindo o jogo… overlay de FPS no F9.');
  } catch (e) { fail(e, 'abrir o jogo'); }
}
function confirmInstall(g) {
  closeContextMenu();
  openConfirm({
    title: `Instalar ${displayName(g)}?`,
    text: `O launcher abre a ${sourceName(g.source)} p/ você confirmar a instalação. Ao terminar, clique em Atualizar na Biblioteca.`,
    okLabel: `Instalar na ${sourceName(g.source)}`, game: g,
    onOk: () => installGame(g),
  });
}
async function installGame(g) {
  toast(`Pedindo a instalação de ${displayName(g)} na ${sourceName(g.source)}…`);
  const res = await callApi('installGame', g.id);
  await adopt(res, res?.error ? null
    : 'Instalação iniciada. Depois clique em Atualizar.');
}
async function rescanLibrary() {
  toast('Procurando jogos e contas…');
  const res = await callApi('rescan');
  if (await adopt(res)) toast(`${pl(state.games.length, 'jogo')} na biblioteca.`);
}
// ---- Contas (Steam/Epic) nas configurações
function fmtSync(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return isNaN(d) ? '' : d.toLocaleString('pt-BR',
    { ...D2, hour: '2-digit', minute: '2-digit' });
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
    if (syncing) lines.push('<span class=aS>Sincronizando…</span>');
    if (typeof acc.gameCount === 'number') {
      lines.push(`${pl(acc.gameCount, 'jogo')} da conta`);
    }
    if (fmtSync(acc.lastSync)) lines.push(`sincronizada em ${fmtSync(acc.lastSync)}`);
  } else {
    lines.push(`Clique em Conectar e faça login na página oficial da ${label} p/ trazer a biblioteca inteira, inclusive não instalados. Nunca digite a senha aqui.`);
    if (syncing) lines.push('<span class=aS>Sincronizando…</span>');
  }
  return `<div class=dl><span class="bU ${acc.connected ? 'a' : ''}"></span><span class=dj>${label}</span><span class="F N">${acc.connected ? 'conectada' : 'não conectada'}</span></div><div class=dk>${lines.join(' · ')} ${acc.error ? `<div class=dc>${esc(acc.error)}</div>` : ''}</div><div class=cG>${acc.connected
      ? `<button data-g=sync data-p="${provider}" ${accountBusy || acc.syncing ? 'disabled' : ''}>${syncing ? 'Sincronizando…' : 'Sincronizar agora'}</button><button data-g="${provider}-disconnect" ${accountBusy ? 'disabled' : ''}>Desconectar</button>`
      : `<button class=o data-g="${provider}-connect" ${accountBusy ? 'disabled' : ''}>${connecting ? `Abrindo a ${label}…` : `Conectar ${label}`}</button>`}</div>`;
}
let lastAccountsKey = '';
function renderAccounts() {
  const acc = state.accounts || {};
  const key = str(acc) + '|' + accountBusy + '|' + accountBusyProvider;
  if (key === lastAccountsKey && $('cg')?.innerHTML) return;
  lastAccountsKey = key;
  for (const [provider, label, nameField] of
       [['steam', 'Steam', 'personaName'], ['epic', 'Epic', 'displayName']]) {
    const a = acc[provider] || {}, el = $({ steam: 'cg', epic: 'dC' }[provider]);
    if (!el) return;
    el.className = `K${a.connected ? ' W' : ''}`;
    el.innerHTML = accountCardHtml(provider, label, a, a[nameField]);
  }
  qa('[data-g]').forEach(b =>
    b.onclick = () => accountAction(b.dataset.g, b.dataset.p));
}
async function accountAction(action, provider) {
  accountBusy = action; accountBusyProvider = provider || ''; renderAccounts();
  try {
    const [prov, act] = action.split('-');
    const label = prov === 'steam' ? 'Steam' : 'Epic';
    const name = action === 'sync' ? 'syncAccounts'
      : `${act}${label}`;
    const res = await callApi(name);
    const msg = action === 'sync' ? 'Conta sincronizada.'
      : act === 'connect' ? `${label} conectada!` : `${label} desconectada.`;
    await adopt(res, res?.error ? null : msg);
  } catch (e) { fail(e, 'concluir. Tente de novo'); }
  accountBusy = ''; accountBusyProvider = ''; renderAccounts();
}
// ---- Pastas de jogos do usuário (configurações + Biblioteca)
let lastFoldersKey = '';
function renderGameFolders() {
  const el = $('bF');
  if (!el) return;
  const folders = state.gameFolders || [];
  const key = folders.join('|');
  if (key === lastFoldersKey && el.innerHTML) return;
  lastFoldersKey = key;
  el.innerHTML = folders.length
    ? folders.map(f => `<div class=bS><span class=bG title="${esc(f)}">${esc(f)}</span><button data-c="${esc(f)}">Remover</button></div>`).join('')
    : '<p class="F N">Nenhuma pasta adicionada.</p>';
  qa('[data-c]', el).forEach(b => {
    b.onclick = async () => {
      toast('Removendo pasta e atualizando…');
      await adopt(await callApi('removeGameFolder', b.dataset.c));
    };
  });
}
async function addGameFolder() {
  toast('Escolha a pasta dos jogos…');
  const res = await callApi('addGameFolder');
  if (await adopt(res)) {
    toast(`${pl(state.games.length, 'jogo')} na biblioteca.`);
  }
}
async function refresh(rescan) {
  if (rescan) return rescanLibrary();
  if (!api?.getState) return;
  state = await api.getState();
  lastStateSig = stateSignature(state);
  render();
}
// Busca com debounce: digitar não re-renderiza a grade a cada tecla.
let searchTimer = null;
function runTopSearch() {
  if (tab === 'store' && !gamePageId) {
    $('ai').value = $('q').value;
    searchStore($('q').value);
    return;
  }
  if (gamePageId) leaveGamePage(); // buscar sai da página e mostra o resultado
  render();
}
on($('q'), 'input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runTopSearch, tab === 'store' ? 450 : 140);
});
on($('ai'), 'input', e => {
  clearTimeout(storeTimer);
  storeTimer = setTimeout(() => searchStore(e.target.value), 450);
});
$('af').onchange = e => { installedOnly = e.target.checked; render(); };
$('bB').value = sortMode;
$('bB').onchange = e => {
  sortMode = e.target.value;
  try { localStorage.setItem('lumeSort', sortMode); } catch {}
  render();
};
for (const [id, key] of SETTING_FIELDS) {
  $(id).addEventListener('change', e => saveSetting(key, e.target.checked));
}
on(document, 'click', e => {
  const btn = e.target.closest?.('[data-d]');
  if (btn) requestFpsElevation(btn);
});
wireCardsOnce();
qa('#aQ button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
on($('D'), 'wheel', e => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { $('D').scrollLeft += e.deltaY; e.preventDefault(); }
}, { passive: false });
click('cT', rescanLibrary); // Atualizar mora na Biblioteca
click('cb', addGameFolder);
click('ba', addGameFolder);
click('dz', async () => { await adopt(await callApi('addManual')); });
click('bs', async () => {
  $('T').hidden = false;
  renderSettings(true); renderAccounts(); renderGameFolders();
  await refresh(false).catch(() => {}); // contas fresquinhas
});
click('bv', () => $('T').hidden = true);
const backdrop = (id, close) => on($(id), 'click', e => { if (e.target === $(id)) close(); });
backdrop('T', () => $('T').hidden = true);
on(document, 'keydown', e => {
  if (!$('L').hidden) {
    if (e.key === 'Escape') { closeContextMenu(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...qa('button', $('L'))];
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
    if (!$('aj').hidden) closeConfirm();
    else if (!$('T').hidden) $('T').hidden = true;
    else if (gamePageId) closeGamePage();
    return;
  }
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (!$('T').hidden || !$('aj').hidden) return;
  if (gamePageId) {
    // Na página: F favorita; Enter/setas são dos botões e da rolagem.
    if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) toggleFav(gamePageId);
    return;
  }
  if (tab === 'achievements' || tab === 'store') return;
  const { games: list } = currentList();
  const i = list.findIndex(g => g.id === selectedId);
  const firstCard = q('.A', $('k'));
  const cardStep = firstCard
    ? firstCard.offsetWidth + parseFloat(getComputedStyle($('k')).columnGap || 20)
    : 204;
  const cols = tab === 'recent' ? 1
    : Math.max(1, Math.floor(($('k').clientWidth - 20) / cardStep));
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
    const el = q(`[data-id="${CSS.escape(selected().id)}"]`);
    const r = el?.getBoundingClientRect();
    openContextMenu(selected().id, r ? r.left + 24 : innerWidth / 2,
      r ? r.bottom - 12 : innerHeight / 2);
  }
});
// ---------- Atualização automática ----------
let updateDismissedFor = null;
function renderUpdate(u) {
  if (!u) return;
  $('cK').textContent = u.currentVersion || '…';
  $('bz').textContent = u.message ||
    'Verifica ao abrir e baixa em segundo plano.';
  const lastResult = $('bx');
  if (lastResult) lastResult.textContent = u.lastResultMessage || '';
  const ready = u.status === 'downloaded';
  $('aM').hidden = !ready;
  $('aV').disabled = ['checking', 'downloading'].includes(u.status);
  const showBanner = ['available', 'downloading', 'downloaded'].includes(u.status)
    && updateDismissedFor !== u.availableVersion;
  $('aa').hidden = !showBanner;
  if (showBanner) {
    $('aL').textContent = ready
      ? `Atualização baixada: versão ${u.availableVersion} pronta.${u.notes ? ` ${u.notes}` : ''}`
      : u.message;
    $('aD').hidden = !ready;
  }
}
async function installUpdate() {
  toast('Instalando atualização e reiniciando…');
  renderUpdate(await api.installUpdate());
}
click('aD', installUpdate);
click('aM', installUpdate);
click('aH', async () => {
  const u = await api.getUpdate();
  updateDismissedFor = u.availableVersion;
  $('aa').hidden = true;
});
click('aV', async () => {
  renderUpdate({ ...(await api.getUpdate()), status: 'checking', message: 'Verificando atualizações…' });
  renderUpdate(await api.checkUpdate());
});
api?.onUpdateStatus?.(renderUpdate);
api?.getUpdate?.().then(renderUpdate).catch(() => {});
api?.onUpdate?.(async () => {
  if (!api?.getState) return;
  const next = await api.getState();
  const sig = stateSignature(next);
  if (sig === lastStateSig) return; // nada visível mudou: sem re-render
  lastStateSig = sig;
  state = next;
  render();
});
api?.onAchievementUnlocked(achievementToast);
refresh(false);

// ---------- Confirmação no estilo do app (instalar / remover) ----------
let confirmOnOk = null;
function openConfirm({ title, text, okLabel, danger = false, game = null, onOk }) {
  $('bn').textContent = title;
  $('ag').textContent = text;
  const ok = $('bh');
  ok.textContent = okLabel;
  ok.className = danger ? 'ak' : 'o';
  $('Y').innerHTML = game ? artHtml(game, 'cover') : '';
  confirmOnOk = onOk;
  $('aj').hidden = false;
  (danger ? $('aJ') : ok).focus();
}
function closeConfirm() { $('aj').hidden = true; confirmOnOk = null; }
click('aJ', closeConfirm);
click('bh', async () => {
  const fn = confirmOnOk;
  closeConfirm();
  if (fn) await fn();
});
backdrop('aj', closeConfirm);

// ---------- Menu de contexto (botão direito num jogo) ----------
function closeContextMenu() { $('L').hidden = true; }
function openContextMenu(id, x, y) {
  const g = gameById(id);
  if (!g) return;
  const menu = $('L');
  const installed = isInstalled(g);
  menu.innerHTML = `<div class=cw>${nameHtml(g)}</div><div class=cO>${sourceName(g.source)} · ${installed ? `${fmtHours(g.playtimeSeconds)} pelo launcher` : 'não instalado'}${g.externalSession ? ' · jogando fora do launcher' : ''}</div>`
    + ctxBtn('play', canPlay(g) ? 'play' : needsPath(g) ? 'folder' : 'download',
        primaryText(g) + (canPlay(g) || needsPath(g) ? '' : '…'))
    + ctxBtn('page', 'gamepad', 'Abrir página do jogo', '<span class=cB>Enter</span>')
    + ctxBtn('fav', g.favorite ? 'starFill' : 'star', g.favorite ? 'Desfavoritar' : 'Favoritar',
        '<span class=cB>F</span>')
    + '<div class=cQ></div>'
    + ctxBtn('ach', 'trophy', 'Atualizar conquistas')
    + ctxBtn('cover', 'image', 'Trocar capa')
    + (removable(g) ? '<div class=cQ></div>' + ctxBtn('remove', 'trash', 'Remover da biblioteca', '', 'danger') : '');
  menu.hidden = false;
  // Posiciona sem sair da tela (vira p/ esquerda/cima perto das bordas).
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  qa('button', menu).forEach(b => b.onclick = () => {
    closeContextMenu();
    ({ play: () => primaryAction(id), page: () => openGamePage(id),
       fav: () => toggleFav(id), ach: () => fetchAchievements(id, null),
       cover: () => setCover(id), remove: () => removeGame(g) })[b.dataset.m]?.();
  });
  q('button', menu)?.focus();
}
on(document, 'pointerdown', e => {
  if (!$('L').hidden && !$('L').contains(e.target)) closeContextMenu();
});
on(document, 'contextmenu', e => {
  if (!e.target.closest('[data-id]') && !$('L').contains(e.target)) closeContextMenu();
});
on(window, 'resize', closeContextMenu);
for (const id of ['k', 'D']) on($(id), 'scroll', closeContextMenu, { passive: true });
on($('k'), 'mouseleave', () => setBackground(selected()));

// ---------- Página do jogo (clique esquerdo / Enter) ----------
// Tela própria estilo PS5: banner grande de fundo (layers hero), logo
// ou nome, jogar/instalar, favoritar, horas, resumo da última sessão com
// dicas, conquistas completas e DLCs. Esc ou Voltar retorna à aba.
function openGamePage(id) {
  if (gamePageId === id) return;
  selectedId = id; selectionExplicit = true; selectionByTab[tab] = id;
  gamePageId = id; gamePageJustOpened = true;
  gamePageAchError = ''; lastGamePageKey = '';
  achUi = { gameId: id, filter: 'all', q: '' }; gpShot = 0;
  closeContextMenu();
  render();
  // Conquistas e detalhes frescos ao abrir a página.
  fetchAchievementsOnOpen(id);
  fetchDetailsOnOpen(id);
}
function leaveGamePage() {
  gamePageId = null; gamePageAchError = '';
  // Foco não fica em botão escondido da página (Enter clicaria nele).
  if ($('f').contains(document.activeElement)) document.activeElement.blur();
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
  return new Date(ms).toLocaleDateString('pt-BR', { ...D2, year: 'numeric' });
}
function renderGamePage(g) {
  const d = achData(g);
  const dlcs = dlcList(g);
  const key = keyOf(g.id, displayName(g), g.namePending ? 1 : 0, g.favorite ? 1 : 0, isInstalled(g) ? 1 : 0,
    g.playtimeSeconds || 0, g.accountPlaytimeMinutes ?? '', g.sizeBytes || 0,
    g.logo || '', g.cover || '', artUrls(g, 'hero')[0] || '',
    g.description || '',
    str(g.lastSession || null),
    str(g.achievements || null),
    g.achievementsSummary?.unlocked ?? '', g.achievementsSummary?.total ?? '',
    achError(g) || '', gamePageAchError,
    gamePageAchLoadingId === g.id ? 1 : 0,
    dlcs.map(x => `${x.name}:${x.installed}`).join(','),
    state.activeGameId || '', state.accounts?.steam?.connected ? 1 : 0,
    state.fpsPermission?.needed ? 1 : 0, state.fpsPermission?.message || '',
    lastPlayedMs(g), detailsVersion,
    achCache[g.id] ? `${achCache[g.id].unlocked}/${achCache[g.id].total}:${achCache[g.id].achievements?.length || 0}:${achCache[g.id].sets?.length || 0}` : '',
    g.externalSession ? 1 : 0, isOwnedGame(g) ? 1 : 0, gamePath(g));
  if (key === lastGamePageKey && !gamePageJustOpened) return;
  lastGamePageKey = key;
  const focusId = document.activeElement?.id || '';
  const accHours = fmtMinutes(g.accountPlaytimeMinutes);
  const running = state.activeGameId === g.id;
  const logo = g.logo || (g.logoCandidates || [])[0] || '';
  const desc = stripHtml(detailsCache[g.id]?.data?.details?.shortDescription || '') || g.description || '';
  // Sem banner: gradiente próprio do jogo atrás da página inteira.
  const page = $('f');
  if (artUrls(g, 'hero').length) page.style.background = '';
  else {
    const hash = hashHue(g.name);
    page.style.background =
      `radial-gradient(circle at 24% 10%,hsl(${hash} 80% 52% / .5),transparent 58%),` +
      `linear-gradient(165deg,hsl(${hash} 55% 26%),#0a0c22 68%)`;
  }
  $('aE').innerHTML = `<div class=dE><button id=cU class=ch>${ico('back')} Voltar</button></div><section class=bo><div class=cF>${logo ? `<img class=cj id=cj src="${esc(logo)}" alt="${esc(displayName(g))}">`
               : `<h1 class=cA>${nameHtml(g)}</h1>`} ${badgesHtml(g, running)} ${desc ? `<p class=dx>${esc(desc)}</p>` : ''}<div class=bV><button class="o bE" id=bQ>${primaryLabel(g)}</button><button id=cZ>${favLabel(g)}</button>${(isOwnedGame(g) || g.source === 'manual' || g.source === 'scan') && !needsPath(g)
            ? ghostBtn('gpPathBtn', `${ico('folder')} ${gamePath(g) ? 'Alterar caminho do jogo' : 'Informar caminho do jogo'}`) : ''}${ghostBtn('gpCoverBtn', 'Trocar capa')}${removable(g) ? ghostBtn('gpRemoveBtn', 'Remover da biblioteca', 'danger') : ''}</div></div><div class=aB aria-hidden=true>${artHtml(g, 'cover')}</div></section><section class="av bq">${accHours ? statHtml(accHours, `tempo na conta ${sourceName(g.source)}`) : ''}${statHtml(fmtHours(g.playtimeSeconds), 'tempo pelo launcher')}${lastSessionStatHtml(g)}<div class=e>${achStatHtml(g)}<span>conquistas</span></div>${fmtLastPlayed(g) ? statHtml(fmtLastPlayed(g), 'última vez jogado') : ''}</section><div class=cd><div class=cV>${detailsHtml(g)}${boxHtml('', `<div class=bf><h3>Conquistas</h3>${d && !d.knownZero ? `<span class=cI>${achCountText(d)}${d.total ? ` desbloqueadas · ${Math.round(d.unlocked / d.total * 100)}%` : ''}</span>` : ''}</div>${achievementsHtml(g, 'db', { full: true })}`, 'ck')}</div><div class=cW>${detailsMetaHtml(g)} ${fpsPermHtml()} ${sessionSectionHtml(g)} ${dlcHtml(g)}</div></div>`;
  click('cU', closeGamePage);
  click('bQ', () => primaryAction(g.id));
  click('cZ', () => toggleFav(g.id));
  click('gpCoverBtn', () => setCover(g.id));
  click('gpRemoveBtn', () => removeGame(g));
  click('db', e => fetchAchievements(g.id, e.currentTarget));
  click('gpPathBtn', () => setGamePathAction(g.id));
  click('bP', () => { delete detailsCache[g.id]; fetchDetailsOnOpen(g.id); });
  qa('[data-i]').forEach(b => b.onclick = () => {
    gpShot = Number(b.dataset.i);
    const main = $('cC');
    const img = q('img', b);
    if (main && img) main.src = img.src;
    qa('[data-i]').forEach(x =>
      x.classList.toggle('y', x === b));
  });
  qa('[data-b]').forEach(b => b.onclick = () => {
    achUi.filter = b.dataset.b;
    qa('[data-b]').forEach(x =>
      x.classList.toggle('y', x === b));
    const list = $('bT');
    if (list) list.innerHTML = achListHtml(g);
  });
  const achSearch = $('az');
  if (achSearch) achSearch.oninput = () => {
    achUi.q = achSearch.value;
    const list = $('bT');
    if (list) list.innerHTML = achListHtml(g);
  };
  const logoImg = $('cj');
  if (logoImg) logoImg.onerror = () => {
    const h = document.createElement('h1');
    h.className = 'cA'; h.textContent = displayName(g);
    logoImg.replaceWith(h);
  };
  if (gamePageJustOpened) {
    gamePageJustOpened = false;
    page.scrollTop = 0;
    $('bQ')?.focus({ preventScroll: true });
  } else if (focusId && $(focusId)) {
    // Rebuild por mudança de estado não rouba o foco de quem navega.
    $(focusId).focus({ preventScroll: true });
  }
}
