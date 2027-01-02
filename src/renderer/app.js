const $ = id => document.getElementById(id);
const qa = (sel, root = document) => root.querySelectorAll(sel);
const q = (sel, root = document) => root.querySelector(sel);
const on = (el, ev, fn, opt) => el.addEventListener(ev, fn, opt);
const click = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
const wire = o => { for (const id in o) click(id, o[id]); };
const hide = (...ids) => ids.forEach(id => $(id).hidden = true);
const api = window.launcher; // preload injeta antes deste script
const keyOf = (...a) => a.join('|');
const str = JSON.stringify;
const gameById = id => state.games.find(g => g.id === id);
const naoFoi = (what, agora = '') => `Não deu p/ ${what}${agora}.`;
const fail = (e, what, agora) => toast(e?.message || naoFoi(what, agora));
const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const dec = n => n.toFixed(1).replace('.', ',');
const sizeGb = g => `${dec(g.sizeBytes / 1e9)} GB`;
const statHtml = (v, l) => `<div class=e><b>${v}</b><span>${l}</span></div>`;
const badgeHtml = (t, cls = '') => `<span class="w${cls ? ' ' + cls : ''}">${t}</span>`;
const cardBadges = g => `${g.favorite ? `<span class=I title="Favorito">${ico('starFill')}</span>` : ''}${isInstalled(g) ? '' : '<span class=ce>Não instalado</span>'}`;
const favLabel = g => g.favorite ? `${ico('starFill')}Favorito` : `${ico('star')}Favoritar`;
const barHtml = w => `<div class=ax><i style="width:${w}%"></i></div>`;
const boxHtml = (title, body) =>
  `<section class=t>${title ? `<h3>${title}</h3>` : ''}${body}</section>`;
const imgHtml = src =>
  `<img src="${esc(src)}" alt loading=lazy data-a=1>`;
const rowHtml = (k, v) => `<div class=dg><span>${k}</span><b>${v}</b></div>`;
const cardAttrs = (g, cls) => `class="${cls}${isInstalled(g) ? '' : ' bi'}" data-id="${esc(g.id)}" role=option aria-selected=false title="${esc(displayName(g))}"`;
const ghostBtn = (id, label) => `<button class=bb id="${id}">${label}</button>`;
const ctxBtn = (act, icon, label) =>
  `<button data-m="${act}" role=menuitem><span class=cR>${ico(icon)}</span>${label}</button>`;
let state = { games: [], accounts: {} };
let tab = 'recent'; // recent | library | favorite | store
let sourceFilter = 'all';  // all | steam | epic | manual | scan | outside
let installedOnly = false; // filtro "Instalado" da Biblioteca
let sortMode = 'name';     // name | recent | hours
try { sortMode = localStorage.getItem('lumeSort') || 'name'; } catch {}
let selectedId = null;
// Seleção INDEPENDENTE por aba: cada aba lembra a sua e trocar de aba
// não vaza o destaque de uma para outra. selectionExplicit = a seleção
// atual veio de ação do usuário nesta aba (não de fallback de lista
// vazia/filtrada); só seleção explícita sobrescreve a lembrada.
let selectionByTab = {};
let selectionExplicit = false;
let prevTab = null, lastDataKey = '';
let lastHeroKey = '', lastDetailKey = '';
// Página do jogo aberta (clique esquerdo/Enter): id do jogo ou null.
// Enquanto aberta, ela é a tela; Esc/Voltar retorna à aba de origem.
let gamePageId = null, lastGamePageKey = '', gamePageJustOpened = false;
let storePage = null, pageExtra = null; // página da Loja fora da biblioteca
let gamePageAchLoadingId = null, gamePageAchError = '';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Assinatura barata do que a tela mostra: state:updated com a mesma
// assinatura não re-renderiza nada (166+ jogos, hover intacto).
let lastStateSig = '';
const esc = s => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Ícones desenhados (SVG inline, traço currentColor): a interface não
// usa emoji nenhum — só texto limpo e estes desenhos simples.
const STAR = 'M12 3l3 6 6 1-4 4 1 6-6-3-6 3 1-6-4-4 6-1Z';
// Valor = d de um path (* = preenchido) ou SVG cru começando com <.
const ICON_PATHS = {
  play: '*M8 5v14l11-7Z',
  download: 'M12 3v11m0 0 5-5m-5 5-5-5M4 17v3h16v-3',
  star: STAR, starFill: '*' + STAR,
  trophy: 'M7 4h10v5a5 5 0 0 1-10 0ZM7 5H4a3 3 0 0 0 3 5M17 5h3a3 3 0 0 1-3 5M12 14v3M8 21h8m-6 0 1-4h2l1 4',
  lock: '<rect x=5 y=11 width=14 height=9 rx=2/><path d="M8 11V8a4 4 0 0 1 8 0v3M12 15v2"/>',
  gamepad: '<rect x=3 y=7 width=18 height=11 rx=5/><path d="M8 11v4M6 13h4"/><circle cx=16 cy=11 r=1 class=f/><circle cx=18 cy=14 r=1 class=f/>',
  image: '<rect x=3 y=5 width=18 height=14 rx=2/><circle cx=9 cy=10 r=2/><path d="m4 17 5-5 4 3 3-3 4 4"/>',
  trash: 'M4 7h16M10 7V4h4v3m-6 0 1 13h6l1-13M10 11v6m4-6v6',
  back: 'M19 12H6m6-6-6 6 6 6',
  warn: 'M12 4 3 20h18Zm0 6v5m0 3v.1',
  check: 'm5 13 4 4L19 7', x: 'm6 6 12 12M18 6 6 18',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  clock: '<circle cx=12 cy=12 r=9/><path d="M12 8v4l3 2"/>',
  library: '<rect x=4 y=4 width=4 height=16 rx=1/><rect x=10 y=4 width=4 height=16 rx=1/><path d="m16 5 4 1-4 15-4-1"/>',
  store: 'M4 9 6 4h12l2 5M4 9h16M5 9v11h14V9M9 13a3 3 0 0 0 6 0',
  sliders: '<path d="M4 7h9m4 0h3M4 12h3m4 0h9M4 17h11m4 0h1"/><circle cx=15 cy=7 r=2/><circle cx=9 cy=12 r=2/><circle cx=17 cy=17 r=2/>',
  search: '<circle cx=11 cy=11 r=7/><path d="m21 21-5-5"/>',
  refresh: 'M20 12a8 8 0 1 1-2-6M20 4v4h-4',
};
const ico = (name, cls = '') => {
  const v = ICON_PATHS[name];
  const inner = v[0] === '<' ? v
    : `<path d="${v.replace('*', '')}"${v[0] === '*' ? ' class=f' : ''}/>`;
  return `<svg class="p${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden=true>${inner}</svg>`;
};
// Barra lateral e ícones do HTML estático nascem daqui (sem SVG duplicado).
// Conquistas só na página do jogo (pedido do Erik): fora da lateral.
$('aQ').innerHTML = [['recent', 'clock', 'Recentes'], ['library', 'library', 'Biblioteca'],
  ['favorite', 'star', 'Favoritos'], ['store', 'store', 'Loja']].map(([t, i, label]) =>
  `<button data-tab="${t}">${ico(i)}${label}</button>`).join('');
$('bs').innerHTML = `${ico('sliders')}Configurações`;
qa('[data-h]').forEach(el => { el.outerHTML = ico(el.dataset.h, el.className); });
const SRC = { steam: 'Steam', epic: 'Epic', gog: 'GOG', manual: 'Fora das lojas', scan: 'Fora das lojas' };
const sourceName = s => SRC[s] || s;
const isInstalled = g => g.installed !== false; // legado sem o campo = instalado
// Jogo adquirido (marcado na Loja) ou manual: pode não estar instalado
// e ganha Jogar quando o usuário informa o caminho do executável.
const gamePath = g => g.executable || g.exePath || '';
const needsPath = g => !isInstalled(g) && !gamePath(g) &&
  (g.owned || g.source === 'manual' || g.source === 'scan');
const canPlay = g => isInstalled(g) || Boolean(gamePath(g));
// Nome em exibição: com namePending o backend manda provisório legível
// (pasta/executável ou 'Buscando nome…'); número cru (appid) NUNCA vira nome.
const isRawNumericName = n => /^\d{3,}$/.test(n.trim());
function displayName(g) {
  const n = g.name.trim();
  return isRawNumericName(n) ? 'Buscando nome…' : n;
}
const nameHtml = g => esc(displayName(g)) + (g.namePending ? '<span class=J>buscando nome</span>' : '');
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
function achData(g) {
  const a = achCache[g.id] || g.achievements || {};
  const s = g.achievementsSummary;
  const list = a.list || a.achievements || [];
  if (a.error && !list.length && !s) return null;
  let total = a.total ?? s?.total ?? null;
  const knownZero = total === 0 && !a.error && !list.length;
  // Lista com bloqueadas é o schema completo: total = tamanho dela.
  // Só desbloqueadas nunca vira denominador.
  if (total ? list.length > total : list.some(x => !x.achieved)) total = list.length;
  if (!total) total = null;
  let unlocked = a.unlocked ?? s?.unlocked ?? null;
  if (list.length) unlocked = Math.max(unlocked || 0, list.filter(x => x.achieved).length);
  if (total && unlocked > total) unlocked = total;
  if (unlocked == null && !total && !list.length && !knownZero) return null;
  return { unlocked: Math.max(0, unlocked || 0), total, list, knownZero,
    sets: a.sets?.length ? a.sets : null };
}
const achCountText = d => d.total ? `${d.unlocked}/${d.total}`
  : `${d.unlocked} desbloqueada${d.unlocked === 1 ? '' : 's'}`;
// Motivo exato (pt-BR) de conquistas indisponíveis vindo do main.
const achError = g => (g.achievementsError || achCache[g.id]?.error || '').trim() || null;
// DLC confirmado já sai da grade no main (groupDlcs) e vem agrupada em
// g.dlcs[] no jogo base; isDlc aqui é só a segunda trava da grade.
const isDlc = g => g.isDlc;
const dlcList = g => g.dlcs || [];
function fmtHours(sec) {
  if (!sec) return '0 h';
  const h = sec / 3600;
  return h < 1 ? `${Math.round(sec / 60)} min` : `${h < 10 ? dec(h) : h.toFixed(0)} h`;
}
const fmtMinutes = min => !min ? null : fmtHours(min * 60);
function lastPlayedMs(g) {
  const s = g.lastSession?.startedAt ? new Date(g.lastSession.startedAt).getTime() : 0;
  const u = g.lastPlayedUnix ? g.lastPlayedUnix * 1000 : 0;
  return Math.max(s, u);
}
// Última sessão jogada PELO launcher. Contrato do main:
// game.lastSession = { startedAt, endedAt, durationSec, tips[],
//   fps: { avg, low1, frameMs, samples, stutterCount } | null,
//   fpsUnavailableReason, achievementsUnlocked: [{name,icon,unlockedAt}] }
// Sem sessão pelo launcher retorna null e a seção nem aparece; campo
// ausente não vira número inventado.
function sessionSummary(g) {
  const ls = g.lastSession;
  if (!ls) return null;
  const f = ls.fps;
  const fps = f?.avg ? { avg: Math.round(f.avg),
    low1: f.low1 ? Math.round(f.low1) : null,
    frameMs: f.frameMs || null, samples: f.samples || null } : null;
  const startedMs = new Date(ls.startedAt).getTime();
  const durationSec = ls.durationSec ||
    Math.round((new Date(ls.endedAt).getTime() - startedMs) / 1000);
  return { fps, durationSec, startedMs,
    fpsReason: fps ? '' : (ls.fpsUnavailableReason || '').trim(),
    achievementsUnlocked: ls.achievementsUnlocked,
    stutterCount: fps ? (f.stutterCount ?? null) : null,
    tips: ls.tips.filter(Boolean) };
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
const fmtSessionWhen = ms => new Date(ms).toLocaleString('pt-BR',
  { ...D2, year: 'numeric', hour: '2-digit', minute: '2-digit' });
// ---- Ponte com o backend: métodos nomeados do preload.
async function syncState(res) {
  if (res?.games) state = res;
  else state = await api.getState();
  lastStateSig = str(state);
}
async function adopt(res, okMsg) {
  if (res.error) { toast(res.error); return false; }
  await syncState(res);
  render();
  if (okMsg) toast(okMsg);
  return true;
}
// ---- Toasts
const pop = (t, ms) => {
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add('am'));
  return setTimeout(() => { t.classList.remove('am'); setTimeout(() => t.hidden = true, 450); }, ms);
};
let toastTimer = null;
function toast(msg) {
  const t = $('G'); t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = pop(t, 4200);
}
let achTimer = null;
function achievementToast(d) {
  const t = $('ae');
  t.innerHTML = `${d.icon ? `<img src="${esc(d.icon)}" alt>` : `<span class=al>${ico('trophy')}</span>`}<div><div class=al>Conquista desbloqueada</div><div>${esc(d.achievementName)}</div>${!isRawNumericName(d.gameName) ? `<div class=N>${esc(d.gameName)}</div>` : ''}</div>`;
  clearTimeout(achTimer);
  achTimer = pop(t, 6500);
}
function currentList() {
  if (tab === 'store') return { games: [], recentFallback: false };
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
function artUrls(g, hero) {
  // Cadeia completa de candidatas da Steam (inclui URL com hash da loja,
  // caso do Zenless Zone Zero); campos únicos são a reserva.
  const all = hero
    ? [...(g.heroCandidates || []), g.hero, g.header, g.capsule, g.cover]
    : [...(g.coverCandidates || []), g.cover, g.capsule, g.header, g.hero];
  return [...new Set(all.filter(Boolean))];
}
// Sem capa: placeholder composto — gradiente próprio do jogo (hash do
// nome), iniciais grandes ao fundo e o nome bem assentado embaixo.
function placeholderHtml(g) {
  const name = displayName(g);
  const hash = hashHue(name);
  const initials = name.split(/[\s:–-]+/).filter(Boolean).slice(0, 2)
    .map(w => w[0].toUpperCase()).join('') || '?';
  return `<div class=u style="background:linear-gradient(165deg,hsl(${hash} 58% 32%),hsl(${(hash + 40) % 360} 62% 14%) 72%,#0d1026)"><span class=au aria-hidden=true>${esc(initials)}</span><span class=bj>${esc(name)}</span></div>`;
}
const artChains = new Map(); // src -> próximas candidatas (fallback sem JSON no DOM)
function artImg(urls, name, extra = 'loading=lazy decoding=async') {
  artChains.set(urls[0], urls.slice(1));
  return `<img src="${esc(urls[0])}" data-l="${esc(name)}" alt ${extra}>`;
}
function artHtml(g) {
  const urls = artUrls(g);
  if (!urls.length) return placeholderHtml(g);
  return artImg(urls, displayName(g));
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
  let h = 0; for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
function applyTone(pair) {
  const r = document.documentElement.style;
  r.setProperty('--c', pair[0]); r.setProperty('--h', pair[1]);
}
function fallbackTonePair(g) {
  const h = hashHue(`${displayName(g)}|${g.source}`);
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
  const url = artUrls(g, true)[0] || artUrls(g)[0];
  if (!url) { toneCache.set(g.id, fallback); return; }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data; // lança se tainted
      const rgb = [d[0], d[1], d[2]];
      const mx = Math.max(...rgb, 1), mn = Math.min(...rgb);
      if ((mx - mn) / mx < 0.12) { toneCache.set(g.id, fallback); return; } // arte cinza: fallback
      const k = Math.min(1, 96 / mx); // escurece p/ tom de fundo, mantendo o matiz
      const deep = rgb.map(v => Math.round(v * k));
      const pair = [`rgb(${deep})`, `rgb(${deep.map(v => Math.round(v * 0.42))})`];
      toneCache.set(g.id, pair);
      if (toneForId === g.id) applyTone(pair);
    } catch { toneCache.set(g.id, fallback); }
  };
  img.onerror = () => toneCache.set(g.id, fallback);
  img.src = url;
}
function setBackground(g) {
  setTone(g);
  const urls = g ? artUrls(g, true) : [];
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
  if (key === lastFiltersKey) return;
  lastFiltersKey = key;
  const opts = [['steam', 'Steam'], ['epic', 'Epic'], ['gog', 'GOG']]
    .filter(([v]) => present.has(v));
  const out = ['manual', 'scan'].filter(v => present.has(v));
  if (out.length) opts.push([out.length > 1 ? 'outside' : out[0], 'Fora das lojas']);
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
function achBarHtml(g) {
  const a = achData(g);
  if (!a || a.knownZero) return '';
  if (!a.total) {
    return `<div class=ah><span class=al>${ico('trophy')} ${achCountText(a)}</span></div>`;
  }
  return `<div class=ah><span class=al>${ico('trophy')}</span>${barHtml(a.unlocked / a.total * 100)}<b>${a.unlocked}/${a.total}</b></div>`;
}
function primaryText(g) {
  if (state.activeGameId === g.id) return 'Em sessão…';
  if (canPlay(g)) return 'Jogar';
  return needsPath(g) ? 'Informar caminho' : 'Instalar';
}
function primaryLabel(g) {
  const t = primaryText(g);
  return `${ico({ Jogar: 'play', Instalar: 'download' }[t] || 'folder')}${t}`;
}
// Indicador discreto de sessão aberta fora do launcher (só se o estado
// trouxer game.externalSession; campo ausente = nada na tela).
// Fileira de selos igual no painel dos Recentes e na página do jogo.
const badgesHtml = (g, running) => `<div class=bp>${badgeHtml(sourceName(g.source))}${g.storeOnly ? badgeHtml('Fora da biblioteca', 'bd') : `${g.owned && !isInstalled(g) ? badgeHtml('Adquirido') : ''}${isInstalled(g) ? '' : badgeHtml('Não instalado', 'bd')}`}${g.sizeBytes ? badgeHtml(sizeGb(g)) : ''}${running ? badgeHtml('em sessão') : ''}${g.externalSession ? badgeHtml('fora do launcher') : ''}</div>`;
function renderSyncNotice() {
  const acc = state.accounts;
  const pending = ['steam', 'epic'].some(p => acc[p]?.syncing &&
    !state.games.some(g => g.source === p &&
      (g.installed === false || g.accountPlaytimeMinutes != null)));
  $('V').hidden = !(tab === 'library' && pending);
}
function render() {
  renderFilters();
  renderSyncNotice();
  renderSettings();
  qa('#aQ>*').forEach(b =>
    b.classList.toggle('y', b.dataset.tab === tab));
  const pageGame = gamePageId
    ? gameById(gamePageId) || (storePage?.id === gamePageId ? storePage : null) : null;
  if (gamePageId && !pageGame) gamePageId = null;
  document.body.dataset.tab = pageGame ? 'game' : tab;
  $('f').hidden = !pageGame;
  const tail = () => { renderAccounts(); renderGameFolders(); renderExcluded(); };
  if (pageGame) {
    setBackground(pageGame);
    hide('ca', 'ao', 'aI', 'ay');
    renderGamePage(pageGame);
    tail();
    return;
  }
  // Seções sem grade de jogos da biblioteca: painel só nos Recentes,
  // grade só em Biblioteca/Favoritos.
  if (tab === 'store') {
    hide('ao', 'aI', 'ca');
    $('ay').hidden = false;
    if (tab !== prevTab) {
      prevTab = tab;
      setTimeout(() => $('ai').focus(), 60);
    }
    renderStore();
    tail();
    return;
  }
  $('ay').hidden = true;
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
  const memberKey = `${tab}|${sourceFilter}|${installedOnly}|${sortMode}|${$('q').value}|${list.map(g => g.id).join(',')}`;
  // Cards/ícones não mostram conquistas: mudança só de conquistas não
  // reconstrói fileira/grade (painel e página têm suas próprias chaves).
  const dataKey = memberKey + '|' + list.map(g =>
    `${g.favorite}${isInstalled(g)}${g.namePending}${g.externalSession}:${displayName(g)}:${g.cover}:${dlcList(g).length}`).join(',');
  const rebuild = dataKey !== lastDataKey;
  lastDataKey = dataKey;
  if (isHome) renderHome(list, sel, recentFallback, rebuild);
  else renderGrid(list, rebuild);
  tail();
}
// Atualiza seleção/vizinhos sem reconstruir o DOM (transição anima de fato).
// Nos Recentes o selecionado cresce de verdade (largura animada no CSS) e
// os vizinhos deslizam abrindo espaço; aqui compensamos o scrollLeft a
// cada frame p/ a borda esquerda do selecionado ficar ancorada onde
// estava (limitada à área visível do trilho) — ele não foge da tela nem
// empurra hero/painel, que têm alturas fixas.
let rowAnchorToken = 0, lastRowAnchorEl = null;
function paintSelection(container) {
  const els = [...container.children].filter(el => el.dataset.id);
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
  settle();
  if (reduced) { container.style.scrollBehavior = ''; return; }
  for (const ms of [120, 260, 520]) setTimeout(() => {
    if (token !== rowAnchorToken || !el.isConnected) return;
    settle();
    if (ms === 520) container.style.scrollBehavior = '';
  }, ms);
}
const removable = g => g.source === 'manual' || g.source === 'scan';
let hoverSelectPos = { x: -999, y: -999 };
// Delegação única p/ fileira e grade: hover só troca seleção/fundo
// (nada de reconstruir DOM), clique abre a página, botão direito menu.
function wireCardsOnce() {
  const cardOf = e => e.target.closest('[data-id]');
  for (const c of [$('D'), $('k')]) {
    on(c, 'mouseover', e => {
      const el = cardOf(e);
      if (!el || el.contains(e.relatedTarget)) return;
      if (c.id === 'k') { setBackground(gameById(el.dataset.id)); return; }
      // Vizinho deslizando p/ baixo do cursor PARADO não rouba a seleção:
      // só seleciona se o mouse se moveu de verdade desde o último hover.
      if (Math.hypot(e.clientX - hoverSelectPos.x, e.clientY - hoverSelectPos.y) < 6) return;
      hoverSelectPos = { x: e.clientX, y: e.clientY };
      select(el.dataset.id, false);
    });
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
    $('D').innerHTML = list.map(g => `<article ${cardAttrs(g, 'B')}>${artHtml(g)}${cardBadges(g)}</article>`).join('') || '<p class=N>Nenhum jogo ainda.</p>';
  }
  paintSelection($('D'));
  const hero = $('R');
  if (!sel) { hero.innerHTML = ''; lastHeroKey = ''; renderDetail(null); return; }
  const heroKey = keyOf(sel.id, displayName(sel), sel.namePending, sel.logo, sel.favorite,
    isInstalled(sel), sel.playtimeSeconds, sel.accountPlaytimeMinutes,
    sel.sizeBytes, str(sel.lastSession), dlcList(sel).length, state.activeGameId);
  if (heroKey === lastHeroKey) { renderDetail(sel); return; }
  lastHeroKey = heroKey;
  const accHours = fmtMinutes(sel.accountPlaytimeMinutes);
  const fps = sessionSummary(sel)?.fps;
  hero.innerHTML = `${sel.logo ? `<img class=aR src="${esc(sel.logo)}" alt data-a=1>` : ''}<h2>${nameHtml(sel)}</h2><p class=cY>${sourceName(sel.source)}${isInstalled(sel) ? '' : ' · não instalado'}${sel.sizeBytes ? ` · ${sizeGb(sel)}` : ''} · ${fmtHours(sel.playtimeSeconds)} pelo launcher${accHours ? ` · ${accHours} na conta ${sourceName(sel.source)}` : ''}${fps ? ` · última sessão ${fps.avg} FPS` : ''}</p><div class=br><button class=o id=cp>${primaryLabel(sel)}</button><button id=cH>${favLabel(sel)}</button></div>`;
  click('cp', () => primaryAction(sel.id));
  click('cH', () => toggleFav(sel.id));
  renderDetail(sel);
}
function gridCardHtml(g) {
  const acc = fmtMinutes(g.accountPlaytimeMinutes), dlcs = dlcList(g).length;
  return `<article ${cardAttrs(g, 'A')}><div class=m>${artHtml(g)}${cardBadges(g)}</div><div class=ad><div class=i>${nameHtml(g)}</div><div class=dB>${sourceName(g.source)} · ${isInstalled(g) ? fmtHours(g.playtimeSeconds) : 'não instalado'}${acc ? ` · ${acc} na conta` : ''}${dlcs ? ` · +${dlcs} DLC${dlcs > 1 ? 's' : ''}` : ''}</div></div></article>`;
}
// Grade em lotes (v0.5.4): 166+ cards de uma vez travavam a abertura
// da Biblioteca. Renderiza 60 e a sentinela puxa o próximo lote ao
// rolar; seleção por teclado além do lote força render até ela.
let gridList = [], gridShown = 0;
const GRID_BATCH = 60;
const gridObserver = new IntersectionObserver(entries => {
  if (entries.some(e => e.isIntersecting)) growGrid();
}, { root: null, rootMargin: '600px' });
function growGrid(upTo = 0) {
  const target = Math.min(gridList.length,
    Math.max(gridShown + GRID_BATCH, upTo));
  if (target <= gridShown) return;
  const sentinel = $('gs');
  const html = gridList.slice(gridShown, target).map(gridCardHtml).join('');
  if (sentinel) sentinel.insertAdjacentHTML('beforebegin', html);
  else $('k').insertAdjacentHTML('beforeend', html);
  gridShown = target;
  const next = $('gs');
  if (next) {
    next.hidden = gridShown >= gridList.length;
    if (!next.hidden) gridObserver.observe(next);
  }
  paintSelection($('k'));
}
function renderGrid(list, rebuild) {
  if (rebuild) {
    gridList = list;
    gridShown = 0;
    $('k').innerHTML = list.length
      ? '<div id=gs aria-hidden=true></div>'
      : `<p class=N>${tab === 'favorite' ? 'Sem favoritos. Aperte F p/ favoritar.' : 'Nada com esse filtro.'}</p>`;
    if (list.length) growGrid();
  } else {
    gridList = list;
    const idx = list.findIndex(g => g.id === selectedId);
    if (idx >= gridShown) growGrid(idx + 1);
  }
  paintSelection($('k'));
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
  const urls = artUrls(g, true);
  const key = keyOf(g.id, displayName(g), g.namePending, isInstalled(g),
    urls[0], g.playtimeSeconds, g.accountPlaytimeMinutes,
    lastPlayedMs(g), state.activeGameId);
  el.hidden = false;
  if (key === lastContinueKey) return;
  lastContinueKey = key;
  const totalSec = (g.playtimeSeconds || 0) + (g.accountPlaytimeMinutes || 0) * 60;
  const ms = lastPlayedMs(g);
  const when = ms ? new Date(ms).toLocaleDateString('pt-BR', { ...D2, year: 'numeric' }) : '';
  el.innerHTML = `${urls.length ? artImg(urls, displayName(g), 'decoding=async') : ''}<div class=ci><span>Continuar jogando</span><h2>${nameHtml(g)}</h2><p>${totalSec ? `${fmtHours(totalSec)} jogadas · ` : ''}${when ? `última vez em ${when} · ` : ''}${sourceName(g.source)}${isInstalled(g) ? '' : ' · não instalado'}</p><div class=br><button class=o id=cL>${primaryLabel(g)}</button><button id=cm>Detalhes</button></div></div>`;
  click('cL', () => primaryAction(g.id));
  click('cm', () => openGamePage(g.id));
  el.onmouseenter = () => setBackground(g);
}
// ---- Loja (aba própria: Recomendados, Promoções e busca) ----
// Contrato defensivo: state.storeHome={recommended:[],promotions:[]}
// e/ou searchCatalog(query)->{results:[...],errors,storeHome?}.
// Item aceito: {name|title, cover|icon, banner|hero|header,
// store|source, price|priceFormatted, originalPrice, discountPercent,
// currency, url, appid|id, genres, storePrices:[{store,price,
// originalPrice,discountPercent,currency,url}], storeHours,
// playtimeMinutes}. Sem storeHome: promoções derivam dos resultados
// com desconto e recomendados dos destaques/resultados; sem nada,
// recomendados vêm da biblioteca (sem preço inventado).
let store = { q: '', loading: false, results: [], errors: [], error: '', busyId: '' };
let storeTimer = null, storeToken = 0, lastStoreKey = '';
let storePools = { rec: [], promo: [], res: [] };
const moneyText = (v, cur) => v == null ? '' : v === 0 ? 'Grátis'
  : `${!cur || cur === 'BRL' ? 'R$' : cur} ${Number(v).toFixed(2).replace('.', ',')}`;
// Preço da busca ({final,initial,formatted}) ou plano da vitrine/página
// ({price,originalPrice}) -> forma única da tela.
function normPrice(o) {
  if (!o || (o.price == null && !o.store)) return null;
  const off = o.discountPercent || 0;
  const price = moneyText(o.price, o.currency);
  const orig = moneyText(o.originalPrice, o.currency);
  return { store: o.store || '', price,
    original: off > 0 && orig !== price ? orig : '',
    discount: off, url: o.url || '', priceNum: o.price ?? null };
}
function normStoreItem(r) {
  if (isRawNumericName(r.name)) return null;
  let prices = (r.storePrices || []).map(normPrice).filter(Boolean);
  if (!prices.length) {
    const p = normPrice(r);
    if (p) prices = [p];
  }
  prices.sort((a, b) => (a.priceNum ?? 1e18) - (b.priceNum ?? 1e18));
  return { ...r, source: r.source || '',
    cover: r.cover || r.icon || '', hero: r.banner || r.hero || '',
    header: r.header || r.banner || '', genres: asList(r.genres),
    description: r.description || '', prices, price: prices[0] || null,
    discount: Math.max(0, ...prices.map(p => p.discount)) };
}
const normStoreList = v => (v || []).map(normStoreItem).filter(Boolean);
const libraryGameFor = r => state.games.find(g =>
  g.id === r.gameId || g.id === r.id ||
  (r.appid && String(g.appid) === String(r.appid)) ||
  (g.name.toLowerCase() === r.name.toLowerCase() &&
    (!r.source || g.source === r.source))) || null;
const storeOwned = r => Boolean(r.owned || libraryGameFor(r));
const offHtml = p => `${p.discount ? `<span class=cy>-${p.discount}%</span>` : ''}${p.original ? `<s>${esc(p.original)}</s>` : ''}`;
function priceHtml(r) {
  const p = r.prices.find(x => x.price);
  if (!p) return '<div class=l><span class=N>Sem preço</span></div>';
  const n = r.prices.filter(x => x.price).length;
  return `<div class=l>${offHtml(p)}<b>${esc(p.price)}</b>${n > 1 ? `<span class=N>menor de ${n} lojas</span>` : ''}</div>`;
}
const ownBtnHtml = r => {
  const owned = storeOwned(r);
  return `<button class="${owned ? '' : 'o'} da" data-j=1 ${owned || store.busyId === r.id ? 'disabled' : ''}>${owned ? 'Na biblioteca'
      : store.busyId === r.id ? 'Marcando…' : 'Marcar adquirido'}</button>`;
};
const storeCardHtml = (r, pool, i) =>
  `<article class=A data-s="${pool}:${i}" title="${esc(r.name)}"><div class=m>${artHtml(r)}</div><div class=ad><div class=i>${esc(r.name)}</div><div class=dB>${esc(sourceName(r.source))}${r.genres ? ` · ${esc(r.genres)}` : ''}</div>${priceHtml(r)}${ownBtnHtml(r)}</div></article>`;
const storeSectionHtml = (title, items, pool, empty) =>
  `<section class=dS><h3>${title}</h3>${items.length
    ? `<div class=dG>${items.map((r, i) => storeCardHtml(r, pool, i)).join('')}</div>`
    : `<p class=F>${empty}</p>`}</section>`;
function calcStorePools() {
  const home = state.storeHome || {};
  let rec = normStoreList(home.recommended);
  let promo = normStoreList(home.promotions);
  const res = normStoreList(store.results);
  if (!promo.length) {
    promo = [...rec, ...res].filter(r => r.discount > 0)
      .sort((a, b) => b.discount - a.discount);
  }
  let recFromLibrary = false;
  if (!rec.length) {
    rec = res.filter(r => !promo.includes(r)).slice(0, 8);
    if (!rec.length) rec = res.slice(0, 8);
    if (!rec.length) {
      recFromLibrary = true;
      rec = state.games.filter(g => !isDlc(g))
        .sort((a, b) => (b.favorite - a.favorite) ||
          lastPlayedMs(b) - lastPlayedMs(a)).slice(0, 8)
        .map(g => normStoreItem({ ...g, gameId: g.id, owned: true }));
    }
  }
  const dedupe = l => [...new Map(l.map(r => [r.id, r])).values()];
  return { rec: dedupe(rec), promo: dedupe(promo), res, recFromLibrary };
}
function renderStore() {
  storePools = calcStorePools();
  const { rec, promo, res, recFromLibrary } = storePools;
  const searching = store.q.length >= 2;
  const key = str([store.loading, store.error, store.errors,
    store.busyId, searching,
    [rec, promo, res].map(l => l.map(r =>
      `${r.id}:${storeOwned(r)}:${r.price?.price}`).join(','))]);
  if (key === lastStoreKey) return;
  lastStoreKey = key;
  $('bt').innerHTML = (store.loading
    ? '<span class=aS>Buscando nas lojas…</span>'
    : store.error ? ''
    : searching
      ? res.length
        ? `${pl(res.length, 'resultado')} para “${esc(store.q)}”.`
        : `Nada para “${esc(store.q)}” nas lojas.`
      : 'Pesquise p/ comparar preços.')
    + (store.loading ? '' : [store.error, ...store.errors].filter(Boolean)
      .map(e => `<span class=dD>${ico('warn')} ${esc(e)}</span>`).join(''));
  $('aN').innerHTML = searching
    ? storeSectionHtml('Resultados', res, 'res',
        'Nada nas lojas.')
    : storeSectionHtml('Recomendados', rec, 'rec',
        'Sem destaques.')
      + (recFromLibrary && rec.length
        ? '<p class=N>Da sua biblioteca.</p>' : '')
      + storeSectionHtml('Promoções', promo, 'promo',
        'Sem promoções agora.');
  qa('[data-s]', $('aN')).forEach(card => {
    const [pool, i] = card.dataset.s.split(':');
    const r = storePools[pool][i];
    card.onmouseenter = () => setBackground(
      { id: `store:${r.id}`, name: r.name, source: r.source, hero: r.hero, cover: r.cover });
    card.onclick = () => openStoreItem(r);
    q('[data-j]', card).onclick = e => {
      e.stopPropagation(); markOwnedAction(r);
    };
  });
}
// Clique na Loja abre a página do jogo: a da biblioteca, se já tiver,
// senão uma página própria com preços por loja (storeOnly).
function openStoreItem(r) {
  const g = libraryGameFor(r);
  pageExtra = { id: g?.id || '', storePrices: r.prices,
    storeHours: r.storeHours, playtimeMinutes: r.playtimeMinutes,
    genres: r.genres };
  if (g) { openGamePage(g.id); return; }
  storePage = { ...r, id: `store:${r.id}`, storeOnly: true,
    installed: false, owned: false, _item: r };
  pageExtra.id = storePage.id;
  openGamePage(storePage.id);
}
// Preços lado a lado na página: uma caixa por loja, menor destacado.
// Sem preço de nenhuma loja, texto honesto (só na página da Loja).
function storePricesHtml(g) {
  const det = detailsCache[g.id]?.data;
  const raw = g.storePrices?.length ? g.storePrices : det?.storePrices || [];
  const prices = raw
    .map(x => normPrice(x, g)).filter(Boolean)
    .sort((a, b) => (a.priceNum ?? 1e18) - (b.priceNum ?? 1e18));
  if (!prices.length) {
    return g.storeOnly ? boxHtml('Preços',
      '<p class=F>Sem preço pelas lojas.</p>') : '';
  }
  const best = prices.find(p => p.priceNum != null);
  return boxHtml('Preços', `<div class=sP>${prices.map(p =>
    `<div class=e><span>${esc(sourceName(p.store))}${best && p === best && prices.length > 1 ? ' · menor preço' : ''}</span><b>${esc(p.price || 'Sem preço')}</b>${p.discount || p.original ? `<div class=l>${offHtml(p)}</div>` : ''}</div>`).join('')}</div>`);
}
// Horas registradas na loja, separadas das horas pelo launcher.
function storeHoursStat(g) {
  const mins = g.storeHours ? g.storeHours * 60
    : g.accountPlaytimeMinutes == null ? g.playtimeMinutes : 0;
  return mins > 0 ? statHtml(fmtHours(mins * 60), 'na loja') : '';
}
const setStore = patch => {
  Object.assign(store, patch); lastStoreKey = ''; renderStore();
  if (gamePageId) { lastGamePageKey = ''; render(); }
};
async function searchStore(q) {
  store.q = q.trim();
  const token = ++storeToken;
  if (store.q.length < 2) {
    setStore({ results: [], errors: [], loading: false, error: '' });
    return;
  }
  setStore({ loading: true, error: '' });
  try {
    const res = await api.searchCatalog(store.q);
    if (token !== storeToken) return; // busca mais nova já assumiu
    store.results = res.results;
    store.errors = Object.values(res.errors || {}).filter(Boolean);
    store.error = '';
  } catch (e) {
    if (token !== storeToken) return;
    Object.assign(store, { results: [], errors: [],
      error: e.message || naoFoi('buscar no catálogo', ' agora') });
  }
  setStore({ loading: false });
}
async function markOwnedAction(r, openAfter = false) {
  setStore({ busyId: r.id });
  try {
    const res = await api.markOwned(r);
    if (res.error) throw new Error(res.error);
    await syncState(res);
    const gid = res.gameId || r.gameId ||
      state.games.find(g => g.owned && g.name === r.name)?.id;
    r.owned = true;
    if (gid) r.gameId = gid;
    lastDataKey = ''; // biblioteca reconstrói com o jogo novo
    toast(`“${r.name}” adquirido.`);
    if (openAfter && gid) {
      storePage = null;
      pageExtra = { ...(pageExtra || {}), id: gid };
      openGamePage(gid);
    }
  } catch (e) { fail(e, 'marcar adquirido'); }
  setStore({ busyId: '' });
}
// ---- Detalhes do jogo (página estilo Steam) ----
// fetchGameDetails(gameId) -> {details:{name,shortDescription,description,
// developers,publishers,releaseDate,genres,screenshots:[],sizeBytes,
// requirements:{minimum,recommended}}|null, pc:{cpu,gpu,ramGB,freeGB}|null,
// evaluation:{vd,checks:[{label,need,have,status}]}|null, error?}
const detailsCache = {};
let detailsVersion = 0, gpShot = 0;
// Descrição/requisitos podem vir com HTML da loja: vira texto com
// parágrafos, nunca HTML cru na tela.
function stripHtml(t) {
  if (!t) return '';
  const ta = document.createElement('textarea');
  ta.innerHTML = t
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
  detailsCache[id] = { loading: true }; bump();
  try {
    const res = await api.fetchGameDetails(id);
    detailsCache[id] = res.error && !res.details && !res.evaluation
      ? { error: res.error } : { data: res, error: res.error || '' };
    // Veio do cache vencido: mostra já e busca o fresco uma vez.
    if (res.refreshing) setTimeout(() => {
      delete detailsCache[id]; fetchDetailsOnOpen(id);
    }, 2500);
  } catch (e) {
    detailsCache[id] = { error: e.message || naoFoi('buscar os detalhes', ' agora') };
  }
  bump();
}
// Requisitos estruturados do backend: {os,cpu,gpu,ramGB,storageGB,raw}
// (details.js) ou texto/objeto solto de outra fonte. raw só aparece
// quando não há campo estruturado, p/ não duplicar a lista.
const gbText = n => `${String(Math.round(n * 10) / 10).replace('.', ',')} GB`;
function reqRows(req) {
  if (!req) return [];
  const rows = [['Sistema', req.os], ['Processador', req.cpu],
    ['Placa de vídeo', req.gpu],
    ['Memória RAM', req.ramGB && gbText(req.ramGB)],
    ['Espaço em disco', req.storageGB && gbText(req.storageGB)],
  ].filter(([, v]) => v);
  if (!rows.length && req.raw) rows.push(['', req.raw]);
  return rows;
}
function reqHtml(title, req) {
  const rows = reqRows(req);
  const body = rows.length
    ? rows.map(([k, v]) => k ? rowHtml(k, esc(v))
        : `<div class=x>${parasHtml(v)}</div>`).join('')
    : '<p class=N>Não informado.</p>';
  return `<div class=dL><h4>${title}</h4>${body}</div>`;
}
// "Roda no seu PC?": veredito honesto + requisito mínimo x seu PC, item
// a item. Contrato: evaluation={verdict:'roda'|'talvez'|'nao-roda'|
// 'sem-dados',checks:[{label,need,have,status:'ok'|'fail'|'unknown'}]},
// pc={cpu,gpu,ramGB,freeGB,os}. Sem evaluation, compara só o que é
// número (RAM/espaço) e marca o resto como sem dados — sem chute.
function evaluationHtml(ev, pc, reqs) {
  if (!ev) return '';
  const min = reqs?.minimum;
  const checks = [...ev.checks];
  // Sistema: backend não compara; versão do Windows citada dos dois
  // lados é comparável sem chute, senão fica sem dados.
  const osNeed = min?.os;
  if (osNeed || pc?.os) {
    const win = t => Number(String(t || '').match(/windows\s*(\d+)/i)?.[1]) || null;
    const wn = win(osNeed), wh = win(pc?.os);
    checks.push({ label: 'Sistema', need: osNeed || '—',
      have: pc?.os || '—',
      status: wn && wh ? (wh >= wn ? 'ok' : 'fail') : 'unknown' });
  }
  const by = st => checks.filter(c => c.status === st);
  const fails = by('fail'), unknown = by('unknown'), oks = by('ok');
  const verdict = { 'nao-roda': 'no', talvez: 'maybe', roda: 'yes' }[ev.verdict] || 'unknown';
  const [label, cls] = { yes: ['Roda no seu PC', 'ok'], maybe: ['Talvez rode', 'bd'],
    no: ['Não deve rodar', 'no'], unknown: ['Sem dados', ''] }[verdict];
  const pcLine = pc ? [pc.cpu, pc.gpu, pc.ramGB && `${gbText(pc.ramGB)} de RAM`,
    pc.freeGB && `${gbText(pc.freeGB)} livres`, pc.os].filter(Boolean).join(' · ') : '';
  const summary = [
    `${oks.length} de ${checks.length} itens atendem.`,
    fails.length ? `Falta: ${fails.map(c => c.label.toLowerCase()).join(', ')}.` : '',
    unknown.length ? `Sem dados: ${unknown.map(c => c.label.toLowerCase()).join(', ')}.` : '',
    reqRows(reqs?.recommended).length ? 'Recomendados abaixo.' : '',
  ].filter(Boolean).join(' ');
  return boxHtml('Roda no seu PC?',
    `<p class="vd ${cls}">${label}</p><p class=N>${esc(summary)}</p>${pcLine ? `<p class=N>Seu PC: ${esc(pcLine)}</p>` : ''}${checks.map(c =>
      `<div class="dJ ${c.status === 'fail' ? 'no' : c.status}"><span class=dh>${c.status === 'ok' ? ico('check') : c.status === 'fail' ? ico('x') : '?'}</span><span class=dN><b>${esc(c.label)}</b><span class=N>Mínimo: ${esc(c.need)}</span><span class=N>Seu PC: ${esc(c.have)}</span></span><span class=cz>${{ ok: 'Atende', fail: 'Não atende', unknown: 'Sem dados' }[c.status]}</span></div>`).join('')}`);
}
function detailsMetaHtml(g) {
  const det = detailsCache[g.id]?.data?.details || {};
  if (!detailsCache[g.id]?.data?.details && !g.genres) return '';
  let release = det.releaseDate || '';
  const rd = release && new Date(release);
  if (rd && !isNaN(rd) && /\d{4}-\d{2}-\d{2}/.test(release)) {
    release = rd.toLocaleDateString('pt-BR');
  }
  const rows = [['Desenvolvedora', asList(det.developers)],
    ['Publicadora', asList(det.publishers)], ['Lançamento', release],
    ['Gêneros', asList(det.genres) || asList(g.genres)],
    ['Tamanho', ((n => !n ? '' : n >= 1e9 ? `${dec(n / 1e9)} GB` : `${Math.round(n / 1e6)} MB`)(det.sizeBytes || (!isInstalled(g) && g.sizeBytes))) ||
      (det.requirements?.minimum?.storageGB
        ? `cerca de ${gbText(det.requirements.minimum.storageGB)}` : '')]]
    .filter(([, v]) => v);
  return rows.length ? boxHtml('Detalhes',
    rows.map(([k, v]) => rowHtml(k, esc(v))).join('')) : '';
}
function detailsHtml(g) {
  const c = detailsCache[g.id];
  if (!c) return '';
  if (c.loading) return boxHtml('Sobre o jogo', '<p class=F><span class=aS>Carregando…</span></p>');
  const det = c.data?.details;
  const ev = evaluationHtml(c.data?.evaluation, c.data?.pc, det?.requirements);
  if (!det && !ev) {
    const msg = g.storeOnly
      ? 'Detalhes indisponíveis.'
      : c.error || 'Sem detalhes.';
    return boxHtml('Sobre o jogo', `<p class=F>${esc(msg)}</p>${c.error ? '<button id=bP>Tentar de novo</button>' : ''}`);
  }
  const shots = det?.screenshots || [];
  const longDesc = det?.description && stripHtml(det.description) !== stripHtml(det.shortDescription || '')
    ? parasHtml(det.description) : '';
  const reqs = det?.requirements
    ? reqHtml('Mínimos', det.requirements.minimum) +
      reqHtml('Recomendados', det.requirements.recommended) : '';
  return `${longDesc ? boxHtml('Sobre o jogo', `<div class=x>${longDesc}</div>`) : ''}${c.error ? `<p class=bk>${ico('warn')} ${esc(c.error)}</p>` : ''}${shots.length ? boxHtml('Imagens', `<img id=cC class=dO src="${esc(shots[Math.min(gpShot, shots.length - 1)])}" alt data-a=1><div class=di>${shots.map((u, i) =>
        `<button data-i="${i}" class="${i === gpShot ? 'y' : ''}" aria-label="Imagem ${i + 1}">${imgHtml(u)}</button>`).join('')}</div>`) : ''}${ev}${reqs ? boxHtml('Requisitos', `<div class=dF>${reqs}</div>`) : ''}`;
}
// Configurações de comportamento (item 10): lê de state.settings com os
// padrões combinados e salva via launcher.saveSettings existente.
const SETTING_FIELDS = [
  ['s1', 'minimizeOnLaunch', true, 'Minimizar ao abrir um jogo',
    'Sai da frente ao abrir o jogo.'],
  ['s2', 'closeToTray', false, 'Fechar para a bandeja',
    'Fechar mantém na bandeja.'],
  ['s3', 'openAtLogin', false, 'Abrir junto com o Windows',
    'Inicia ao entrar no Windows.'],
  ['s4', 'watchExternalGames', false, 'Detectar jogos abertos por fora',
    'Conta a sessão aberta por fora.'],
  ['s5', 'overlayDetailed', false, 'Overlay detalhado (CPU/GPU/RAM)',
    'No F9: consumo e temperatura.'],
];
$('dr').innerHTML = SETTING_FIELDS.map(([id, , , title, desc]) => `<div class=bL><div><strong>${title}</strong><span class=N>${desc}</span></div><label class=ac><input type=checkbox id="${id}"><span class=aZ></span></label></div>`).join('');
let lastSettingsKey = '';
function renderSettings(force = false) {
  const st = state.settings || {};
  const key = SETTING_FIELDS.map(([, k, d]) => st[k] ?? d).join('|');
  if (!force && key === lastSettingsKey) return;
  lastSettingsKey = key;
  for (const [id, k, d] of SETTING_FIELDS) $(id).checked = st[k] ?? d;
}
async function saveSetting(key, value) {
  const next = { ...(state.settings || {}), [key]: value };
  try {
    const res = await api.saveSettings(next);
    if (res.error) throw new Error(res.error);
    await syncState(res);
    // Se o estado devolvido ainda não ecoa a chave, mantém o valor local
    // p/ o interruptor não brigar com o usuário.
    if (state.settings?.[key] === undefined) {
      state.settings = { ...(state.settings || {}), [key]: value };
    }
    lastSettingsKey = ''; renderSettings();
    toast('Salvo.');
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
  const msg = perm.message.trim()
    || 'FPS exige administrador. Tempo e conquistas seguem contando.';
  return `<section class=bc><h3>${ico('warn')} Permissão de FPS</h3><p>${esc(msg)}</p><button class=o data-d>Permitir medição</button></section>`;
}
async function requestFpsElevation(btn) {
  btn.disabled = true; btn.textContent = 'Pedindo permissão…';
  try {
    const res = await api.requestFpsElevation();
    if (res.error) throw new Error(res.error);
    await adopt(res, res.message || 'Permissão concedida.');
    if (!res.ok && btn.isConnected) {
      btn.disabled = false; btn.textContent = 'Permitir medição';
    }
  } catch (e) {
    fail(e, 'pedir a permissão', ' agora');
    if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Permitir medição'; }
  }
}
const toggleFav = async id => adopt(await api.toggleFavorite(id));
function excludeGame(g) {
  closeContextMenu();
  openConfirm({
    title: `Excluir “${displayName(g)}” da biblioteca?`,
    text: 'Some da biblioteca e dos Recentes e não volta sozinho, '
      + 'nem abrindo o jogo por fora. Dá p/ restaurar nas Configurações.',
    okLabel: 'Excluir', danger: true, game: g,
    onOk: async () => {
      const res = await api.excludeGame(g.id);
      selectedId = null; selectionExplicit = false; lastDataKey = '';
      selectionByTab = {};
      await adopt(res, 'Jogo excluído. Restaure nas Configurações.');
    },
  });
}
let lastExcludedKey = '';
function renderExcluded() {
  const el = $('ex');
  if (!el) return;
  const list = state.excludedGames || [];
  const key = str(list);
  if (key === lastExcludedKey && el.innerHTML) return;
  lastExcludedKey = key;
  el.innerHTML = list.length
    ? list.map(x => `<div class=bS><span>${esc(x.name || x.id)}`
      + ` <span class=N>${esc(sourceName(x.source))}</span></span>`
      + `<button data-x="${esc(x.id)}">Restaurar</button></div>`).join('')
    : '<p class=N>Nenhum jogo excluído.</p>';
  qa('[data-x]', el).forEach(b => {
    b.onclick = async () => {
      await adopt(await api.restoreExcluded(b.dataset.x),
        'Jogo restaurado.');
    };
  });
}
async function setCover(id) {
  const res = await api.setCover(id);
  if (res.canceled) return;
  await adopt(res, 'Capa trocada.');
}
function removeGame(g) {
  // Confirmação abre por cima (inclusive da página do jogo); se remover,
  // o jogo some do estado e a página fecha sozinha no próximo render.
  closeContextMenu();
  openConfirm({
    title: `Remover “${displayName(g)}”?`,
    text: 'Sai da biblioteca e não volta.',
    okLabel: 'Remover', danger: true, game: g,
    onOk: async () => {
      const res = await api.removeGame(g.id);
      selectedId = null; selectionExplicit = false; lastDataKey = '';
      selectionByTab = {};
      await adopt(res, 'Jogo removido.');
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
    const idx = gridList.findIndex(g => g.id === id);
    if (idx >= gridShown) growGrid(idx + 1);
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
// "Última sessão": só existe se o jogo já foi jogado pelo
// launcher (sessionSummary != null). Mostra o que houver de real — FPS
// média, 1% low, ms por quadro, tempo da sessão e as conquistas
// desbloqueadas naquela sessão — sem preencher lacuna com invenção.
function sessionSummaryHtml(g) {
  const s = sessionSummary(g);
  if (!s) return '';
  let stats = '';
  if (s.fps) {
    stats = statHtml(s.fps.avg, 'FPS média')
      + (s.fps.low1 ? statHtml(s.fps.low1, '1% low') : '')
      + (s.fps.frameMs ? statHtml(`${s.fps.frameMs.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ms`, 'por quadro') : '');
  }
  const dur = fmtDuration(s.durationSec);
  if (dur) stats += statHtml(dur, 'sessão');
  const meta = [fmtSessionWhen(s.startedMs),
    s.fps?.samples && `${Math.round(s.fps.samples).toLocaleString('pt-BR')} quadros`,
    s.stutterCount != null && `${pl(s.stutterCount, 'travadinha')} detectada${s.stutterCount === 1 ? '' : 's'}`]
    .filter(Boolean).join(' · ');
  // Conquistas da sessão: lista real quando houve; texto curto quando o
  // jogo tem conquistas e nenhuma caiu; silêncio quando não tem.
  let achPart = '';
  if (s.achievementsUnlocked.length) {
    achPart = `<p><strong>Conquistas nesta sessão</strong></p><div>${s.achievementsUnlocked.map(x =>
      achItemHtml({ name: x.name, icon: x.icon, achieved: true, unlockTime: x.unlockedAt }, false, '')).join('')}</div>`;
  } else {
    const d = achData(g);
    if (d && !d.knownZero && (d.total > 0 || d.list.length)) {
      achPart = '<p class=N>Sem conquistas.</p>';
    }
  }
  return `${stats ? `<div class=av>${stats}</div>` : ''}${!s.fps ? `<p><strong>FPS indisponível</strong> nesta sessão.</p>${s.fpsReason ? `<p class=F>${esc(s.fpsReason)}</p>` : ''}` : ''}${meta ? `<p class=N>${meta}</p>` : ''}${achPart}${s.tips.length ? `<ul>${s.tips.map(t => `<li>${esc(t)}`).join('')}</ul>` : ''}`;
}
// Stat "última sessão" das fileiras de stats: FPS média quando medida,
// senão o tempo da sessão; sem sessão pelo launcher, nem o stat aparece.
function lastSessionStatHtml(g) {
  const s = sessionSummary(g);
  if (!s) return '';
  if (s.fps) return statHtml(`${s.fps.avg} FPS`, 'sessão');
  const dur = fmtDuration(s.durationSec);
  return dur ? statHtml(dur, 'sessão') : '';
}
// Seção completa (painel dos Recentes e página do jogo); vazia quando o
// jogo nunca foi jogado pelo launcher.
function sessionSectionHtml(g) {
  if (!sessionSummary(g)) return '';
  return boxHtml('Última sessão', sessionSummaryHtml(g));
}
// Resposta do fetchAchievements: estado completo (formato antigo) ou o
// formato estendido {achievements,total,unlocked,sets,error} guardado no
// achCache. Devolve true se algo chegou.
async function applyAchievementsRes(id, res) {
  if (res.error && !res.achievements && !res.games) return res.error;
  if (res.achievements || res.games) {
    if (res.achievements) achCache[id] = res;
    if (res.games) state = res;
    lastStateSig = str(state);
    render();
    return res.error || true;
  }
  return (await adopt(res)) ? true : naoFoi('buscar as conquistas', ' agora');
}
const tryFetchAch = async id => {
  try { return await applyAchievementsRes(id, await api.fetchAchievements(id)); }
  catch (e) { return e.message || naoFoi('buscar as conquistas', ' agora'); }
};
async function fetchAchievements(id, btn) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Buscando…';
  const r = await tryFetchAch(id);
  const ok = r === true;
  toast(ok ? 'Atualizado.' : r);
  if (!ok && btn.isConnected) { btn.disabled = false; btn.textContent = label; }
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
  const done = x.achieved;
  // Oculta e não feita: mascarada de verdade (sem nome, descrição ou ícone reais).
  const masked = x.hidden && !done;
  const icon = masked ? '' : done ? x.icon : (x.iconGray || x.icon);
  const when = done ? fmtUnlockTime(x.unlockTime) : '';
  return `<div class="${full ? 'ab' : 'c'} ${done ? 'h' : 'g'}">${icon ? imgHtml(icon)
      : `<span class=Z aria-hidden=true>${ico(done ? 'trophy' : 'lock')}</span>`}<div><b>${esc(masked ? 'Conquista oculta' : x.name)}</b>${masked ? '<p>Continue jogando p/ descobrir.</p>'
      : x.description ? `<p>${esc(x.description)}</p>` : ''}${when ? `<p>${whenPrefix}${when}</p>` : ''}</div></div>`;
}
// Filtro/busca das conquistas na página do jogo (estado só da tela;
// trocar filtro ou digitar re-renderiza só a lista, sem perder o foco).
let achUi = { gameId: null, filter: 'all', q: '' };
const achWhenMs = x => typeof x.unlockTime === 'number'
  ? x.unlockTime : (new Date(x.unlockTime).getTime() || 0);
const sortedAch = d => [...d.list].sort((x, y) =>
  y.achieved - x.achieved || achWhenMs(y) - achWhenMs(x) ||
  x.hidden - y.hidden);
function achListHtml(g) {
  const d = achData(g);
  if (!d?.list?.length) return '';
  const q = achUi.q.trim().toLowerCase();
  const visible = x => {
    if (achUi.filter === 'done' && !x.achieved) return false;
    if (achUi.filter === 'locked' && x.achieved) return false;
    if (!q) return true;
    const masked = x.hidden && !x.achieved;
    return (masked ? 'conquista oculta' : `${x.name} ${x.description}`)
      .toLowerCase().includes(q);
  };
  const shown = sortedAch(d).filter(visible);
  if (!shown.length) return '<p class=F>Nada com esse filtro.</p>';
  const grid = items => `<div class=cS>${items.map(x => achItemHtml(x, true)).join('')}</div>`;
  const sets = d.sets?.length ? d.sets : null;
  if (!sets) return grid(shown);
  // Conjuntos (base/DLCs) separados, cada um com progresso próprio.
  const bySet = new Map(sets.map(st => [st.name, []]));
  const rest = [];
  for (const x of shown) (bySet.has(x.set) ? bySet.get(x.set) : rest).push(x);
  const head = (name, u, t) => `<div class=bA><b>${esc(name)}</b>${t ? barHtml(Math.min(100, u / t * 100)) + `<span>${u}/${t} · ${Math.round(u / t * 100)}%</span>` : `<span>${u} desbloqueadas</span>`}</div>`;
  let html = sets.map(st => {
    const items = bySet.get(st.name);
    // Sem itens marcados com o conjunto, mostra só o progresso dele.
    return head(st.name, st.unlocked, st.total) + (items.length ? grid(items) : '');
  }).join('');
  if (rest.length) {
    html += (sets.some(st => bySet.get(st.name).length) ? head('Outras', rest.filter(x => x.achieved).length, null) : '')
      + grid(rest);
  }
  return html;
}
// Conquistas: completa na página do jogo (full: todas, desbloqueadas e
// bloqueadas com ícone), resumida no painel lateral dos Recentes.
function achievementsHtml(g, btnId = 'dv', { full = false } = {}) {
  const d = achData(g);
  const bar = achBarHtml(g);
  const btn = `<button id="${btnId}">Atualizar</button>`;
  // Motivo exato vindo do backend (campo opcional) tem prioridade sobre
  // qualquer texto genérico por fonte; na página, o erro da busca ao
  // abrir também entra aqui.
  const reasonText = achError(g) ||
    (full && gamePageId === g.id ? gamePageAchError : '');
  const reason = reasonText ? `<p class=bk>${ico('warn')} ${esc(reasonText)}</p>` : '';
  const loading = full && gamePageAchLoadingId === g.id;
  if (d?.list?.length) {
    if (full) {
      if (achUi.gameId !== g.id) achUi = { gameId: g.id, filter: 'all', q: '' };
      const pct = d.total ? Math.round(d.unlocked / d.total * 100) : null;
      const fbtn = (v, label) => `<button data-b="${v}" class="${achUi.filter === v ? 'y' : ''}">${label}</button>`;
      // Total desconhecido: sem barra nem percentual inventados.
      return `${reason}${d.total ? `<div class=ah><span class=al>${ico('trophy')}</span>${barHtml(pct)}<b>${d.unlocked}/${d.total} · ${pct}%</b></div>` : ''}<div class=aF><nav class=be>${fbtn('all', 'Todas')}${fbtn('done', 'Feitas')}${fbtn('locked', 'Não feitas')}</nav><input id=az type=search placeholder="Buscar…" aria-label="Buscar conquista" value="${esc(achUi.q)}"></div><div id=bT>${achListHtml(g)}</div><div class=cE>${btn}</div>`;
    }
    const sorted = sortedAch(d), shown = sorted.slice(0, 6);
    return `${reason}${bar}${btn}<div>${shown.map(x => achItemHtml(x, false)).join('')}</div>${sorted.length > shown.length
        ? `<p class=N>+${sorted.length - shown.length} na página do jogo.</p>` : ''}`;
  }
  if (d?.knownZero) return '<p class=F>Sem conquistas neste jogo.</p>';
  if (loading) return `${reason}<p class=F>Buscando…</p>`;
  if (d) return `${reason}${full && !d.total ? '' : bar}<p class=F>Lista não chegou. Atualize.</p>${btn}`;
  if (reason) return `${reason}${btn}`;
  // Sem conquistas ainda: sempre explica o motivo conforme a fonte.
  if (g.storeOnly) {
    return '<p class=F>Conquistas na biblioteca.</p>';
  }
  const why = g.source === 'steam'
    ? state.accounts?.steam?.connected
      ? 'Sem conquistas. Clique em Atualizar.'
      : 'Conecte a Steam p/ ver conquistas.'
    : { epic: 'Epic: overlay dela (Shift+F3).',
        gog: 'Sem fonte de conquistas.',
        catalog: 'Sem fonte de conquistas.' }[g.source]
      || 'Sem conquistas locais.';
  return `<p class=F>${why}</p>${btn}`;
}
// DLCs agrupadas no jogo base (só aparece se o backend mandar alguma).
function dlcHtml(g) {
  const dlcs = dlcList(g);
  if (!dlcs.length) return '';
  return boxHtml(`DLCs (${dlcs.length})`, `<ul class=Q>${dlcs.map(d => { const src = d.cover || d.icon || d.header; return `<li>${src ? `<img class=dA src="${esc(src)}" alt loading=lazy data-a=1>` : ''}<span>${esc(d.name)}</span>${badgeHtml(d.installed ? 'instalada' : 'não instalada', d.installed ? '' : 'bd')}`; }).join('')}</ul>`);
}
// Stat de conquistas: x/y com total real; só "X desbloqueadas" quando
// o total é desconhecido (null); "indisponível" com motivo do backend;
// "—" só quando não há nem resumo nem motivo.
function achStatHtml(g) {
  const d = achData(g);
  if (d?.knownZero) return '<span class=bu>nenhuma</span>';
  if (d?.total) return `${d.unlocked}/${d.total}`;
  if (d) return `<span class=bu>${achCountText(d)}</span>`;
  return achError(g) ? '<span class=bu>indisponível</span>' : '—';
}
// Painel de detalhes: SÓ na home/Recentes.
function renderDetail(g) {
  const d = $('r');
  if (!g) {
    if (lastDetailKey !== 'none') {
      d.innerHTML = '<h2>Recentes</h2><p class=F>Nada selecionado.</p>';
      lastDetailKey = 'none';
    }
    return;
  }
  const detailKey = str(g) + keyOf(state.activeGameId, state.fpsPermission?.needed,
    state.fpsPermission?.message, state.accounts?.steam?.connected,
    achCache[g.id]?.achievements?.length, achError(g));
  if (detailKey === lastDetailKey) return; // hover repetido não reconstrói
  lastDetailKey = detailKey;
  const running = state.activeGameId === g.id;
  const accHours = fmtMinutes(g.accountPlaytimeMinutes);
  d.innerHTML = `<h2>${nameHtml(g)}</h2>${badgesHtml(g, running)}<div class=br><button class=o id=bY>${primaryLabel(g)}</button><button id=aG aria-label="${g.favorite ? 'Desfavoritar' : 'Favoritar'}">${ico(g.favorite ? 'starFill' : 'star')}</button></div><div class=av>${statHtml(fmtHours(g.playtimeSeconds), 'pelo launcher')}${accHours ? statHtml(accHours, `na conta ${sourceName(g.source)}`) : ''}${storeHoursStat(g)}${lastSessionStatHtml(g)}${statHtml(achStatHtml(g), 'conquistas')}</div>${achBarHtml(g)}${fpsPermHtml()}${sessionSectionHtml(g)}${boxHtml('Conquistas', `<div id=dP>${achievementsHtml(g)}</div>`)}${dlcHtml(g)}${`<section class="t br">${ghostBtn('coverBtn', 'Trocar capa')}${removable(g) ? ghostBtn('removeBtn', 'Remover') : ''}</section>`}`;
  wire({ bY: () => primaryAction(g.id), aG: () => toggleFav(g.id),
    coverBtn: () => setCover(g.id), removeBtn: () => removeGame(g),
    dv: e => fetchAchievements(g.id, e.currentTarget) });
}
async function setGamePathAction(id) {
  try {
    const res = await api.setGamePath(id);
    if (res.canceled) return;
    lastGamePageKey = ''; lastDetailKey = ''; lastDataKey = '';
    await adopt(res, 'Caminho salvo.');
  } catch (e) { fail(e, 'salvar o caminho'); }
}
async function primaryAction(id) {
  if (storePage?.id === id) return markOwnedAction(storePage._item, true);
  const g = gameById(id);
  if (needsPath(g)) return setGamePathAction(id);
  if (!canPlay(g)) return confirmInstall(g);
  try {
    const res = await api.launch(id);
    if (await adopt(res)) toast('Abrindo… F9 mostra o FPS.');
  } catch (e) { fail(e, 'abrir o jogo'); }
}
function confirmInstall(g) {
  closeContextMenu();
  openConfirm({
    title: `Instalar ${displayName(g)}?`,
    text: `Abre a ${sourceName(g.source)} p/ confirmar.`,
    okLabel: `Instalar na ${sourceName(g.source)}`, game: g,
    onOk: () => installGame(g),
  });
}
async function installGame(g) {
  toast(`Instalando ${displayName(g)} na ${sourceName(g.source)}…`);
  const res = await api.installGame(g.id);
  await adopt(res, res.error ? null
    : 'Instalação iniciada.');
}
async function rescanLibrary() {
  toast('Procurando jogos…');
  const res = await api.rescan();
  if (await adopt(res)) toast(`${pl(state.games.length, 'jogo')} na biblioteca.`);
}
// ---- Contas (Steam/Epic) nas configurações
const fmtSync = ts => ts ? new Date(ts).toLocaleString('pt-BR',
  { ...D2, hour: '2-digit', minute: '2-digit' }) : '';
let accountBusy = '', accountBusyProvider = '';
// Card de conta: conectar é só clicar e logar na página oficial da loja.
// Nenhum campo técnico, nenhuma senha no launcher.
function accountCardHtml(provider, label, acc, name) {
  const syncing = !!acc.syncing ||
    (accountBusy === 'sync' && accountBusyProvider === provider);
  const connecting = accountBusy === `${provider}-connect`;
  const sync = fmtSync(acc.lastSync);
  const lines = acc.connected
    ? [`Olá, <strong>${esc(name || 'jogador')}</strong>`,
       acc.gameCount != null && `${pl(acc.gameCount, 'jogo')} da conta`,
       sync && `sincronizada em ${sync}`]
    : [`Abre a página oficial da ${label} e traz a biblioteca. Nunca digite a senha aqui.`];
  if (syncing) lines.splice(1, 0, '<span class=aS>Sincronizando…</span>');
  return `<b>${label}</b> <span class=N>${acc.connected ? 'conectada' : 'não conectada'}</span><div>${lines.filter(Boolean).join(' · ')}${acc.error ? `<div class=dc>${esc(acc.error)}</div>` : ''}<div>${acc.connected
      ? `<button data-g=sync data-p="${provider}" ${accountBusy || acc.syncing ? 'disabled' : ''}>${syncing ? 'Sincronizando…' : 'Sincronizar'}</button><button data-g="${provider}-disconnect" ${accountBusy ? 'disabled' : ''}>Desconectar</button>`
      : `<button class=o data-g="${provider}-connect" ${accountBusy ? 'disabled' : ''}>${connecting ? `Abrindo a ${label}…` : `Conectar ${label}`}</button>`}</div>`;
}
let lastAccountsKey = '';
function renderAccounts() {
  const acc = state.accounts || {};
  const key = str(acc) + '|' + accountBusy + '|' + accountBusyProvider;
  if (key === lastAccountsKey && $('cg').innerHTML) return;
  lastAccountsKey = key;
  for (const [provider, label, nameField, elId] of
       [['steam', 'Steam', 'personaName', 'cg'], ['epic', 'Epic', 'displayName', 'dC']]) {
    const a = acc[provider] || {}, el = $(elId);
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
    const res = await api[name]();
    const msg = action === 'sync' ? 'Sincronizado.'
      : act === 'connect' ? `${label} conectada!` : `${label} desconectada.`;
    await adopt(res, res.error ? null : msg);
  } catch (e) { fail(e, 'concluir. Tente de novo'); }
  accountBusy = ''; accountBusyProvider = ''; renderAccounts();
}
// ---- Pastas de jogos do usuário (configurações + Biblioteca)
let lastFoldersKey = '';
function renderGameFolders() {
  const el = $('bF');
  const folders = state.gameFolders || [];
  const key = folders.join('|');
  if (key === lastFoldersKey && el.innerHTML) return;
  lastFoldersKey = key;
  el.innerHTML = folders.length
    ? folders.map(f => `<div class=bS><span title="${esc(f)}">${esc(f)}</span><button data-c="${esc(f)}">Remover</button></div>`).join('')
    : '<p class=N>Nenhuma pasta.</p>';
  qa('[data-c]', el).forEach(b => {
    b.onclick = async () => {
      toast('Removendo pasta…');
      await adopt(await api.removeGameFolder(b.dataset.c));
    };
  });
}
async function addGameFolder() {
  toast('Escolha a pasta…');
  const res = await api.addGameFolder();
  if (await adopt(res)) {
    toast(`${pl(state.games.length, 'jogo')} na biblioteca.`);
  }
}
const refresh = async () => { await syncState(); render(); };
// Busca com debounce: digitar não re-renderiza a grade a cada tecla.
let searchTimer = null;
on($('q'), 'input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (tab === 'store' && !gamePageId) {
      $('ai').value = $('q').value;
      searchStore($('q').value);
      return;
    }
    if (gamePageId) leaveGamePage(); // buscar sai da página
    render();
  }, tab === 'store' ? 450 : 140);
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
  on($(id), 'change', e => saveSetting(key, e.target.checked));
}
on(document, 'click', e => {
  const btn = e.target.closest('[data-d]');
  if (btn) requestFpsElevation(btn);
});
wireCardsOnce();
qa('#aQ>*').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
wire({ cT: rescanLibrary, cb: addGameFolder, ba: addGameFolder,
  dz: async () => adopt(await api.addManual()) });
click('bs', async () => {
  $('T').hidden = false;
  renderSettings(true); renderAccounts(); renderGameFolders(); renderExcluded();
  await refresh().catch(() => {}); // contas fresquinhas
});
click('bv', () => $('T').hidden = true);
const backdrop = (id, close) => on($(id), 'click', e => { if (e.target === $(id)) close(); });
backdrop('T', () => $('T').hidden = true);
on(document, 'keydown', e => {
  if (!$('L').hidden) {
    if (e.key === 'Escape') closeContextMenu();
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
    if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) toggleFav(gamePageId);
    return;
  }
  if (tab === 'store') return;
  const { games: list } = currentList();
  const i = list.findIndex(g => g.id === selectedId);
  const sel = selected();
  let step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && tab !== 'recent') {
    const firstCard = q('.A', $('k'));
    const cardStep = firstCard
      ? firstCard.offsetWidth + parseFloat(getComputedStyle($('k')).columnGap || 20)
      : 204;
    const cols = Math.max(1, Math.floor(($('k').clientWidth - 20) / cardStep));
    step = e.key === 'ArrowDown' ? cols : -cols;
  }
  if (step && list[i + step]) select(list[i + step].id, true);
  else if (e.key === 'Enter' && sel) {
    // Botão focado (Jogar/Favoritar do hero/painel): Enter é dele.
    if (document.activeElement.tagName !== 'BUTTON') openGamePage(sel.id);
  } else if ((e.key === 'f' || e.key === 'F') && sel) toggleFav(sel.id);
});
// ---------- Atualização automática ----------
let updateDismissedFor = null;
function renderUpdate(u) {
  $('cK').textContent = u.currentVersion;
  $('bz').textContent = u.message;
  $('bx').textContent = u.lastResultMessage;
  const ready = u.status === 'downloaded';
  $('aM').hidden = !ready;
  $('aV').disabled = ['checking', 'downloading'].includes(u.status);
  const showBanner = ['available', 'downloading', 'downloaded'].includes(u.status)
    && updateDismissedFor !== u.availableVersion;
  $('aa').hidden = !showBanner;
  if (showBanner) {
    $('aL').textContent = ready
      ? `Versão ${u.availableVersion} baixada e pronta.${u.notes ? ` ${u.notes}` : ''}`
      : u.message;
    $('aD').hidden = !ready;
  }
}
async function installUpdate() {
  toast('Instalando e reiniciando…');
  renderUpdate(await api.installUpdate());
}
wire({ aD: installUpdate, aM: installUpdate });
click('aH', async () => {
  updateDismissedFor = (await api.getUpdate()).availableVersion;
  $('aa').hidden = true;
});
click('aV', async () => {
  renderUpdate({ ...(await api.getUpdate()), status: 'checking', message: 'Verificando…' });
  renderUpdate(await api.checkUpdate());
});
api.onUpdateStatus(renderUpdate);
api.getUpdate().then(renderUpdate).catch(() => {});
api.onUpdate(async () => {
  const next = await api.getState();
  const sig = str(next);
  if (sig === lastStateSig) return; // nada visível mudou: sem re-render
  lastStateSig = sig;
  state = next;
  render();
});
api.onAchievementUnlocked(achievementToast);
refresh();

// ---------- Confirmação no estilo do app (instalar / remover) ----------
let confirmOnOk = null;
function openConfirm({ title, text, okLabel, danger = false, game = null, onOk }) {
  $('bn').textContent = title;
  $('ag').textContent = text;
  const ok = $('bh');
  ok.textContent = okLabel;
  ok.className = danger ? 'ak' : 'o';
  $('Y').innerHTML = game ? artHtml(game) : '';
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
  const menu = $('L');
  menu.innerHTML = `<div class=cw>${nameHtml(g)}</div><div class=cO>${sourceName(g.source)} · ${isInstalled(g) ? `${fmtHours(g.playtimeSeconds)} pelo launcher` : 'não instalado'}${g.externalSession ? ' · fora do launcher' : ''}</div>`
    + ctxBtn('play', canPlay(g) ? 'play' : needsPath(g) ? 'folder' : 'download',
        primaryText(g) + (canPlay(g) || needsPath(g) ? '' : '…'))
    + ctxBtn('page', 'gamepad', 'Abrir página')
    + ctxBtn('fav', g.favorite ? 'starFill' : 'star', g.favorite ? 'Desfavoritar' : 'Favoritar')
    + ctxBtn('ach', 'trophy', 'Atualizar')
    + ctxBtn('cover', 'image', 'Trocar capa')
    + ctxBtn('exclude', 'x', 'Excluir da biblioteca')
    + (removable(g) ? ctxBtn('remove', 'trash', 'Remover') : '');
  menu.hidden = false;
  // Posiciona sem sair da tela (vira p/ esquerda/cima perto das bordas).
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  qa('button', menu).forEach(b => b.onclick = () => {
    closeContextMenu();
    ({ play: () => primaryAction(id), page: () => openGamePage(id),
       fav: () => toggleFav(id), ach: () => fetchAchievements(id, b),
       cover: () => setCover(id), exclude: () => excludeGame(g),
       remove: () => removeGame(g) })[b.dataset.m]();
  });
  q('button', menu).focus();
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
  // Conquistas e detalhes frescos ao abrir a página. Fora da
  // biblioteca não há fonte de conquistas: a seção explica.
  if (storePage?.id !== id) fetchAchievementsOnOpen(id);
  fetchDetailsOnOpen(id);
}
function leaveGamePage() {
  gamePageId = null; gamePageAchError = '';
  storePage = null; pageExtra = null;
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
function renderGamePage(g) {
  if (pageExtra?.id === g.id) g = { ...g, ...pageExtra };
  const d = achData(g);
  const key = str(g) + keyOf(gamePageAchError, gamePageAchLoadingId === g.id,
    state.activeGameId, state.accounts?.steam?.connected,
    state.fpsPermission?.needed, state.fpsPermission?.message, detailsVersion,
    achCache[g.id]?.achievements?.length, achCache[g.id]?.sets?.length,
    achError(g), store.busyId);
  if (key === lastGamePageKey && !gamePageJustOpened) return;
  lastGamePageKey = key;
  const focusId = document.activeElement.id;
  const lastMs = lastPlayedMs(g);
  const lastPlayed = lastMs ? new Date(lastMs).toLocaleDateString('pt-BR', { ...D2, year: 'numeric' }) : '';
  const accHours = fmtMinutes(g.accountPlaytimeMinutes);
  const running = state.activeGameId === g.id;
  const logo = g.logo || (g.logoCandidates || [])[0] || '';
  const desc = stripHtml(detailsCache[g.id]?.data?.details?.shortDescription || '') || g.description || asList(g.genres);
  // Sem banner: gradiente próprio do jogo atrás da página inteira.
  const page = $('f');
  if (artUrls(g, true).length) page.style.background = '';
  else {
    const hash = hashHue(g.name);
    page.style.background =
      `linear-gradient(165deg,hsl(${hash} 55% 26%),#0a0c22 68%)`;
  }
  $('aE').innerHTML = `<button id=cU>${ico('back')}Voltar</button><section class=bo><div>${logo ? `<img class=cj id=cj src="${esc(logo)}" alt="${esc(displayName(g))}">`
               : `<h1 class=cA>${nameHtml(g)}</h1>`}${badgesHtml(g, running)}${desc ? `<p class=dx>${esc(desc)}</p>` : ''}<div class=bV>${g.storeOnly
            ? `<button class="o bE" id=bQ ${store.busyId ? 'disabled' : ''}>${store.busyId ? 'Marcando…' : 'Marcar adquirido'}</button>`
            : `<button class="o bE" id=bQ>${primaryLabel(g)}</button><button id=cZ>${favLabel(g)}</button>${(g.owned || g.source === 'manual' || g.source === 'scan') && !needsPath(g)
            ? ghostBtn('gpPathBtn', `${ico('folder')}${gamePath(g) ? 'Alterar caminho' : 'Informar caminho'}`) : ''}`}${g.storeOnly ? '' : ghostBtn('gpCoverBtn', 'Trocar capa') + ghostBtn('gpExcludeBtn', 'Excluir') + (removable(g) ? ghostBtn('gpRemoveBtn', 'Remover') : '')}</div></div><div class=aB aria-hidden=true>${artHtml(g)}</div></section><section class="av bq">${accHours ? statHtml(accHours, `na conta ${sourceName(g.source)}`) : ''}${storeHoursStat(g)}${g.storeOnly ? '' : statHtml(fmtHours(g.playtimeSeconds), 'pelo launcher')}${lastSessionStatHtml(g)}${statHtml(achStatHtml(g), 'conquistas')}${lastPlayed ? statHtml(lastPlayed, 'última vez') : ''}</section><div class=cd><div class=cV>${detailsHtml(g)}${boxHtml('', `<div class=aF><h3>Conquistas</h3>${d && !d.knownZero ? `<span class=al>${achCountText(d)}${d.total ? ` · ${Math.round(d.unlocked / d.total * 100)}%` : ''}</span>` : ''}</div>${achievementsHtml(g, 'db', { full: true })}`)}</div><div class=cW>${storePricesHtml(g)}${detailsMetaHtml(g)}${g.storeOnly ? '' : fpsPermHtml()}${sessionSectionHtml(g)}${dlcHtml(g)}</div></div>`;
  wire({ cU: closeGamePage, bQ: () => primaryAction(g.id),
    cZ: () => toggleFav(g.id), gpCoverBtn: () => setCover(g.id),
    gpRemoveBtn: () => removeGame(g), gpExcludeBtn: () => excludeGame(g),
    db: e => fetchAchievements(g.id, e.currentTarget),
    gpPathBtn: () => setGamePathAction(g.id),
    bP: () => { delete detailsCache[g.id]; fetchDetailsOnOpen(g.id); } });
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
    $('bQ').focus({ preventScroll: true });
  } else if (focusId && $(focusId)) {
    // Rebuild por mudança de estado não rouba o foco de quem navega.
    $(focusId).focus({ preventScroll: true });
  }
}
