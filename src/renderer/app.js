const $ = id => document.getElementById(id);
let state = { games: [], accounts: {}, overlayHotkey: null };
let tab = 'recent';        // recent | library | favorite
let sourceFilter = 'all';  // all | steam | epic | manual | scan | outside
let selectedId = null;
// Seleção INDEPENDENTE por aba: cada aba lembra a sua e trocar de aba
// não vaza o destaque de uma para outra. selectionExplicit = a seleção
// atual veio de ação do usuário nesta aba (não de fallback de lista
// vazia/filtrada); só seleção explícita sobrescreve a lembrada.
const selectionByTab = { recent: null, library: null, favorite: null };
let selectionExplicit = false;
let prevTab = null, prevSelectedId = null, lastMemberKey = '', lastDataKey = '';
let lastHeroKey = '', lastDetailKey = '';
// Página do jogo aberta (clique esquerdo/Enter): id do jogo ou null.
// Enquanto aberta, ela é a tela; Esc/Voltar retorna à aba de origem.
let gamePageId = null, lastGamePageKey = '', gamePageJustOpened = false;
let gamePageAchLoadingId = null, gamePageAchError = '';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
const ico = name => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name] || ''}</svg>`;
const SRC = { steam: 'Steam', epic: 'Epic', manual: 'Fora das lojas', scan: 'Fora das lojas' };
const sourceName = s => SRC[s] || (window.lumeLibrary?.sourceNames || {})[s] || s;
const isInstalled = g => g.installed !== false; // legado sem o campo = instalado
// Conquistas do jogo a partir de qualquer formato que o estado traga:
// achievementsSummary {unlocked,total}, achievements {unlocked,total,list},
// achievements como array direto, ou achievementsUnlocked/achievementsTotal
// soltos. O total pode ser null (desconhecido): nesse caso NÃO inventamos
// denominador — a UI mostra só "X desbloqueadas". Lista legada sem campo
// total usa o tamanho da lista como total. total === 0 explícito significa
// "o jogo não tem conquistas" (knownZero), diferente de total desconhecido.
// Item da lista (campos aceitos): name|displayName|title,
// description|desc, icon|iconUrl|image, iconGray|iconLocked|lockedIcon|
// grayIcon, achieved|unlocked|isUnlocked, hidden|isHidden|secret,
// unlockTime|unlockedAt|unlocktime (epoch s/ms ou ISO), percent|
// globalPercent|unlockPercent opcional.
const achAchieved = x => !!(x?.achieved ?? x?.unlocked ?? x?.isUnlocked);
const achHidden = x => !!(x?.hidden ?? x?.isHidden ?? x?.secret);
const achName = x => x?.name || x?.displayName || x?.title || '';
const achDesc = x => x?.description || x?.desc || '';
const achIcon = x => x?.icon || x?.iconUrl || x?.image || '';
const achIconGray = x => x?.iconGray || x?.iconLocked || x?.lockedIcon || x?.grayIcon || '';
const achWhen = x => x?.unlockTime ?? x?.unlockedAt ?? x?.unlocktime ?? x?.dateUnlocked ?? null;
function achData(g) {
  const s = g.achievementsSummary || {};
  const a = Array.isArray(g.achievements) ? {} : (g.achievements || {});
  const list = Array.isArray(g.achievements) ? g.achievements
    : Array.isArray(a.list) ? a.list
    : Array.isArray(g.achievementsList) ? g.achievementsList : [];
  const num = v => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
  let unlocked = [s.unlocked, a.unlocked, g.achievementsUnlocked]
    .map(num).find(v => v != null);
  // Lista presente manda na contagem visível; resumo maior indica lista
  // parcial (só parte chegou) — vale o maior dos dois, sem inventar.
  if (list.length) unlocked = Math.max(unlocked || 0, list.filter(achAchieved).length);
  const totalField = [s.total, a.total, g.achievementsTotal]
    .map(num).find(v => v != null) ?? null;
  const totalFieldPresent = 'total' in s || 'total' in a || g.achievementsTotal !== undefined;
  let total = totalField != null && totalField > 0 ? totalField : null;
  const knownZero = totalField === 0 && !list.length;
  if (total == null && !totalFieldPresent && list.length) total = list.length;
  // Itens reais na lista nunca ficam fora do denominador.
  if (total != null && list.length > total) total = list.length;
  if (total != null && unlocked != null && unlocked > total) unlocked = total;
  if (unlocked == null && total == null && !list.length && !knownZero) return null;
  return { unlocked: Math.max(0, unlocked || 0), total, list, knownZero };
}
const achCountText = d => !d ? ''
  : d.total ? `${d.unlocked}/${d.total}`
  : `${d.unlocked} ${d.unlocked === 1 ? 'desbloqueada' : 'desbloqueadas'}`;
// Motivo exato (pt-BR) de conquistas indisponíveis, se o backend mandar
// em algum destes campos opcionais. Sem o campo, cai no texto por fonte.
const achError = g => {
  const v = g.achievementsError || g.achievementsReason ||
    g.achievements?.error || g.achievements?.reason ||
    g.achievementsSummary?.error || g.achievementsSummary?.reason;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
};
// DLC: backend pode marcar o item (isDlc/dlc/type/kind/category) ou
// agrupar no jogo base (dlcs[] no base, parentGameId/baseGameId no item).
// Sem nenhum campo, comportamento atual (item aparece como jogo).
const isDlc = g => g.isDlc === true || g.dlc === true ||
  g.type === 'dlc' || g.kind === 'dlc' || g.category === 'dlc' ||
  (Array.isArray(g.categories) &&
    g.categories.some(c => /^(dlc|addons?)$/i.test(String(c)))) ||
  !!(g.parentGameId || g.baseGameId || g.parentAppId);
function dlcList(g) {
  const out = [], seen = new Set();
  const push = (name, installed, art = '') => {
    const n = String(name || '').trim();
    if (!n) return;
    // Dedupe tolerante: "Jogo: Phantom Liberty (DLC)" == "Phantom Liberty".
    const norm = n.toLowerCase()
      .replace(new RegExp('^' + g.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').toLowerCase() + '\\s*[:\\-–]\\s*'), '')
      .replace(/\s*\([^)]*dlc[^)]*\)\s*$/, '').trim();
    if (seen.has(norm)) return;
    seen.add(norm);
    out.push({ name: n, art: art || '',
      installed: installed === false ? false : installed === true ? true : null });
  };
  for (const d of [].concat(g.dlcs || [], g.dlcList || [], g.addons || [], g.expansions || [])) {
    if (typeof d === 'string') push(d, null);
    else if (d) push(d.name || d.title, d.installed, d.cover || d.icon || d.header || '');
  }
  // Itens DLC soltos na lista apontando para este jogo base.
  for (const x of state.games) {
    if (x.id === g.id || !isDlc(x)) continue;
    const parent = x.parentGameId || x.baseGameId;
    if ((parent && parent === g.id) ||
        (x.parentAppId && g.appid && String(x.parentAppId) === String(g.appid))) {
      push(x.name, x.installed, x.cover || x.icon || x.header || '');
    }
  }
  return out;
}
function fmtHours(sec) {
  if (!sec) return '0 h';
  const h = sec / 3600;
  return h < 1 ? `${Math.round(sec / 60)} min` : `${h.toFixed(h < 10 ? 1 : 0).replace('.', ',')} h`;
}
const fmtMinutes = min => !min ? null : fmtHours(min * 60);
function lastPlayedMs(g) {
  const s = g.lastSession?.startedAt ? new Date(g.lastSession.startedAt).getTime() : 0;
  const u = g.lastPlayedUnix ? g.lastPlayedUnix * 1000 : 0;
  const a = g.lastPlayedAt ? new Date(g.lastPlayedAt).getTime() : 0;
  return Math.max(s || 0, u || 0, a || 0);
}
// Resumo da última sessão jogada PELO launcher. Contrato esperado do main:
// game.lastSession = { startedAt, endedAt, durationSec,
//   fps: { avg, low1, frameMs, samples } | null,
//   fpsUnavailableReason: string,
//   achievementsUnlocked: [{ name, icon, unlockedAt }] }
// Formato legado aceito ao mesmo tempo: game.lastFps = { hasData, avgFps,
// onePercentLowFps, avgFrameMs, frameCount, stutterCount, tips, error }.
// Retorna null quando o jogo nunca foi jogado pelo launcher — aí a seção
// simplesmente não aparece. Campo ausente não vira número inventado.
function sessionSummary(g) {
  const ls = g.lastSession && typeof g.lastSession === 'object' ? g.lastSession : null;
  const f = g.lastFps && typeof g.lastFps === 'object' ? g.lastFps : null;
  const lsHas = ls && (ls.startedAt || ls.endedAt || ls.durationSec != null ||
    ls.fps || ls.fpsUnavailableReason || Array.isArray(ls.achievementsUnlocked));
  const legacyHas = !!(f && (f.hasData || f.error));
  if (!lsHas && !legacyHas) return null;
  const pos = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  let fps = null;
  if (ls?.fps && pos(ls.fps.avg)) {
    fps = { avg: Math.round(pos(ls.fps.avg)),
      low1: pos(ls.fps.low1) ? Math.round(pos(ls.fps.low1)) : null,
      frameMs: pos(ls.fps.frameMs), samples: pos(ls.fps.samples) };
  } else if (f?.hasData && pos(f.avgFps)) {
    fps = { avg: Math.round(pos(f.avgFps)),
      low1: pos(f.onePercentLowFps) ? Math.round(pos(f.onePercentLowFps)) : null,
      frameMs: pos(f.avgFrameMs), samples: pos(f.frameCount) };
  }
  const startedMs = ls?.startedAt ? new Date(ls.startedAt).getTime() : NaN;
  const endedMs = ls?.endedAt ? new Date(ls.endedAt).getTime() : NaN;
  let durationSec = pos(ls?.durationSec) ?? pos(f?.durationSec);
  if (!durationSec && Number.isFinite(startedMs) && Number.isFinite(endedMs) && endedMs > startedMs) {
    durationSec = Math.round((endedMs - startedMs) / 1000);
  }
  return {
    fps,
    fpsReason: !fps
      ? String(ls?.fpsUnavailableReason || f?.error || '').trim() : '',
    durationSec,
    startedMs: Number.isFinite(startedMs) ? startedMs : null,
    // null = main não informou; array (mesmo vazio) = informação real.
    achievementsUnlocked: Array.isArray(ls?.achievementsUnlocked)
      ? ls.achievementsUnlocked : null,
    stutterCount: Number.isFinite(Number(f?.stutterCount)) && f?.hasData
      ? Number(f.stutterCount) : null,
    tips: Array.isArray(f?.tips) ? f.tips.filter(Boolean) : [],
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
// ---- Ponte com o backend: método nomeado do preload, senão invoke genérico
// (window.api.invoke / launcher.invoke). Sem nenhum dos dois, avisa sem quebrar.
async function callApi(names, channel, ...args) {
  for (const n of [].concat(names)) {
    if (typeof window.launcher?.[n] === 'function') return window.launcher[n](...args);
  }
  if (typeof window.api?.invoke === 'function') return window.api.invoke(channel, ...args);
  if (typeof window.launcher?.invoke === 'function') return window.launcher.invoke(channel, ...args);
  return { error: 'Este recurso ainda não está disponível nesta versão do launcher.' };
}
async function adopt(res, okMsg) {
  if (res?.error) { toast(res.error); return false; }
  if (res?.games) state = res;
  else if (window.launcher?.getState) state = await window.launcher.getState();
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
    ${d.gameName ? `<div class="atGame">${esc(d.gameName)}</div>` : ''}</div>`;
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(achTimer);
  achTimer = setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.hidden = true, 500); }, 6500);
}
function currentList() {
  const query = $('search').value;
  const q0 = query.trim().toLowerCase();
  // Busca acha o jogo base pelo nome de uma DLC dele também.
  const matchesQuery = g => !q0 || g.name.toLowerCase().includes(q0) ||
    dlcList(g).some(d => d.name.toLowerCase().includes(q0));
  let result;
  if (window.lumeLibrary?.visibleGames) {
    result = window.lumeLibrary.visibleGames(state.games,
      { tab, source: sourceFilter === 'outside' ? 'all' : sourceFilter, query });
  } else { // fallback local (preload antigo/mock): nunca esconde não instalado
    const q = query.trim().toLowerCase();
    let list = state.games.filter(matchesQuery);
    if (tab === 'favorite') list = list.filter(g => g.favorite);
    else if (tab === 'recent' && !q) {
      const played = list.filter(g => lastPlayedMs(g) > 0).sort((a, b) => lastPlayedMs(b) - lastPlayedMs(a));
      result = played.length ? { games: played.slice(0, 12), recentFallback: false }
        : { games: list.slice(0, 12), recentFallback: true };
      list = result.games;
    }
    if (sourceFilter !== 'all' && sourceFilter !== 'outside') list = list.filter(g => g.source === sourceFilter);
    result = { games: list, recentFallback: result?.recentFallback || false };
  }
  let list = [...(result.games || [])];
  if (sourceFilter === 'outside') list = list.filter(g => g.source === 'manual' || g.source === 'scan');
  // Garantia: biblioteca/busca/favoritos nunca escondem jogo da conta
  // não instalado, mesmo se a lógica de filtro do backend mudar.
  if (tab !== 'recent' || query.trim()) {
    const q = query.trim().toLowerCase();
    const seen = new Set(list.map(g => g.id));
    for (const g of state.games) {
      if (seen.has(g.id) || isDlc(g) || !matchesQuery(g)) continue;
      if (tab === 'favorite' && !g.favorite) continue;
      if (sourceFilter === 'outside' && g.source !== 'manual' && g.source !== 'scan') continue;
      if (sourceFilter !== 'all' && sourceFilter !== 'outside' && g.source !== sourceFilter) continue;
      list.push(g);
    }
  }
  // DLC marcada/agrupada pelo backend nunca vira card/tile separado:
  // ela aparece nos detalhes do jogo base (dlcList).
  list = list.filter(g => !isDlc(g));
  return { games: list, recentFallback: !!result.recentFallback };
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
  let hash = 0; for (const c of g.name) hash = (hash * 31 + c.charCodeAt(0)) % 360;
  const initials = g.name.split(/[\s:–-]+/).filter(Boolean).slice(0, 2)
    .map(w => w[0].toUpperCase()).join('') || '?';
  return `<div class="placeholder" style="background:radial-gradient(circle at 28% 16%,hsl(${hash} 88% 64% / .55),transparent 62%),radial-gradient(circle at 88% 92%,hsl(${(hash + 70) % 360} 80% 55% / .35),transparent 55%),linear-gradient(165deg,hsl(${hash} 58% 32%),hsl(${(hash + 40) % 360} 62% 14%) 72%,#0d1026)"><span class="phInitials" aria-hidden="true">${esc(initials)}</span><span class="phName">${esc(g.name)}</span></div>`;
}
function artHtml(g, kind) {
  const urls = artUrls(g, kind);
  if (!urls.length) return placeholderHtml(g);
  return `<img src="${esc(urls[0])}" data-fallbacks="${esc(JSON.stringify(urls.slice(1)))}" data-name="${esc(g.name)}" alt="" loading="lazy">`;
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
// Fundo hero: dois layers, crossfade com zoom bem suave (sem deslize).
let bgToken = 0, bgFront = null, bgUrl = '';
function setBackground(g, dir = 0) {
  const urls = g ? [...new Set([...(g.heroCandidates || []), g.hero, g.capsule, g.header, g.cover].filter(Boolean))] : [];
  if (!urls.length) {
    bgUrl = ''; bgToken++;
    document.querySelectorAll('.bgLayer').forEach(el => el.classList.remove('on'));
    return;
  }
  if (urls[0] === bgUrl) return;
  const token = ++bgToken;
  const tryNext = i => {
    if (token !== bgToken || i >= urls.length) return;
    const img = new Image();
    img.onload = () => {
      if (token !== bgToken) return;
      bgUrl = urls[i];
      const next = bgFront === $('bgA') ? $('bgB') : $('bgA');
      next.style.backgroundImage = `url("${urls[i]}")`;
      next.classList.add('on'); // só crossfade: banner troca sem mover nada
      if (bgFront && bgFront !== next) bgFront.classList.remove('on');
      bgFront = next;
    };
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
  $('filters').innerHTML = opts.length > 1
    ? [`<button data-source="all" class="${sourceFilter === 'all' ? 'active' : ''}">Todas</button>`,
       ...opts.map(([v, label]) => `<button data-source="${v}" class="${sourceFilter === v ? 'active' : ''}">${label}</button>`)].join('')
    : '';
  $('filters').querySelectorAll('button').forEach(b => b.onclick = () => {
    sourceFilter = b.dataset.source; render();
  });
}
function moveTabPill() {
  const btn = document.querySelector('#tabs button.active');
  const pill = $('tabPill');
  if (!btn || !pill) return;
  pill.style.width = `${btn.offsetWidth}px`;
  pill.style.transform = `translateX(${btn.offsetLeft}px)`;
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
  document.querySelectorAll('#tabs button').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === tab));
  moveTabPill();
  const { games: list, recentFallback } = currentList();
  if (!list.some(g => g.id === selectedId)) {
    // Seleção desta aba fora da lista atual (troca de aba, busca/filtro
    // escondendo, jogo removido): volta p/ a lembrada desta aba se ela
    // estiver visível, senão o 1º da lista — sem apagar a lembrada,
    // p/ ela voltar quando a busca/filtro sair.
    const remembered = selectionByTab[tab];
    selectedId = list.some(g => g.id === remembered) ? remembered : (list[0]?.id || null);
    selectionExplicit = selectedId === remembered;
    if (!remembered) selectionByTab[tab] = selectedId;
  } else if (!selectionExplicit && selectionByTab[tab] &&
             selectionByTab[tab] !== selectedId &&
             list.some(g => g.id === selectionByTab[tab])) {
    // Estava num fallback (busca/filtro escondia a lembrada): ela voltou
    // para a lista, então restaura a seleção desta aba.
    selectedId = selectionByTab[tab];
    selectionExplicit = true;
  } else if (selectionExplicit || !selectionByTab[tab]) {
    selectionByTab[tab] = selectedId;
  }
  const sel = list.find(g => g.id === selectedId) || null;
  // Página do jogo aberta: ela é a tela (banner do jogo de fundo, sem
  // fileira/grade/filtros). Se o jogo sumiu do estado (removido), a
  // página fecha sozinha e a aba volta como estava.
  const pageGame = gamePageId
    ? state.games.find(g => g.id === gamePageId) || null : null;
  if (gamePageId && !pageGame) gamePageId = null;
  $('filters').style.display = pageGame ? 'none' : '';
  $('gamePage').hidden = !pageGame;
  if (pageGame) {
    setBackground(pageGame, dir);
    $('empty').hidden = true;
    $('homeView').hidden = true;
    $('gridView').hidden = true;
    renderGamePage(pageGame);
    renderAccounts();
    renderGameFolders();
    prevSelectedId = selectedId;
    return;
  }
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
  const memberKey = `${tab}|${sourceFilter}|${$('search').value}|${list.map(g => g.id).join(',')}`;
  // Cards/ícones não mostram conquistas: mudança só de conquistas não
  // reconstrói fileira/grade (painel e página têm suas próprias chaves).
  const dataKey = memberKey + '|' + list.map(g =>
    `${g.favorite ? 1 : 0}${isInstalled(g) ? 1 : 0}:${g.cover || ''}:${dlcList(g).length}`).join(',');
  const stagger = memberKey !== lastMemberKey;
  const rebuild = dataKey !== lastDataKey;
  lastMemberKey = memberKey; lastDataKey = dataKey;
  if (isHome) renderHome(list, sel, recentFallback, rebuild, stagger);
  else renderGrid(list, sel, rebuild, stagger);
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
function wireCards(container, mode) {
  container.querySelectorAll('[data-id]').forEach(el => {
    const id = el.dataset.id;
    if (mode === 'home') {
      // Hover seleciona: o ícone cresce abrindo espaço e os vizinhos
      // deslizam. Como eles se movem, um vizinho pode deslizar para
      // baixo do cursor PARADO e disparar mouseenter — isso não pode
      // roubar a seleção (oscilaria). Só seleciona no hover se o mouse
      // se moveu de verdade desde a última seleção por hover.
      el.addEventListener('mouseenter', e => {
        if (Math.hypot(e.clientX - hoverSelectPos.x, e.clientY - hoverSelectPos.y) < 6) return;
        hoverSelectPos = { x: e.clientX, y: e.clientY };
        select(id, false);
      });
      // Clique esquerdo abre a página do jogo (jogar/instalar é lá,
      // no menu de contexto ou nos botões do hero/painel).
      el.addEventListener('click', () => openGamePage(id));
    } else {
      // Biblioteca/Favoritos: hover só destaca o card (+ banner de fundo);
      // clique esquerdo abre a página do jogo, sem jogar/instalar direto.
      el.addEventListener('mouseenter', () => {
        const g = state.games.find(x => x.id === id);
        if (g) setBackground(g);
      });
      el.addEventListener('click', () => openGamePage(id));
    }
    el.addEventListener('contextmenu', e => {
      e.preventDefault();
      select(id, false);
      openContextMenu(id, e.clientX, e.clientY);
    });
  });
}
function renderHome(list, sel, recentFallback, rebuild, stagger) {
  $('recentNotice').hidden = !(recentFallback && list.length);
  if (rebuild) {
    $('row').innerHTML = list.map((g, i) => `
      <article class="tile ${isInstalled(g) ? '' : 'notInstalled'}" data-id="${esc(g.id)}"
        role="option" aria-selected="false" title="${esc(g.name)}" style="--i:${Math.min(i, 14)}">
        ${artHtml(g, 'tile')}${g.favorite ? `<span class="fav" title="Favorito">${ico('starFill')}</span>` : ''}
        ${isInstalled(g) ? '' : '<span class="installBadge">Não instalado</span>'}
      </article>`).join('') || '<p class="notice">Nenhum jogo por aqui ainda.</p>';
    wireCards($('row'), 'home');
  }
  paintSelection($('row'));
  const hero = $('heroInfo');
  if (!sel) { hero.innerHTML = ''; lastHeroKey = ''; renderDetail(null); return; }
  const heroKey = [sel.id, sel.name, sel.logo || '', sel.favorite ? 1 : 0,
    isInstalled(sel) ? 1 : 0, sel.playtimeSeconds || 0, sel.accountPlaytimeMinutes ?? '',
    sel.sizeBytes || 0, JSON.stringify(sel.lastSession || null),
    sel.lastFps?.avgFps ?? '', dlcList(sel).length,
    state.activeGameId || ''].join('|');
  if (heroKey === lastHeroKey) { renderDetail(sel); return; }
  lastHeroKey = heroKey;
  const accHours = fmtMinutes(sel.accountPlaytimeMinutes);
  hero.innerHTML = `
    ${sel.logo ? `<img class="logoImg" src="${esc(sel.logo)}" alt="" data-remove-on-error="1">` : ''}
    <h2>${esc(sel.name)}</h2>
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
function renderGrid(list, sel, rebuild, stagger) {
  if (rebuild) {
    $('grid').innerHTML = list.map((g, i) => `
      <article class="gcard ${stagger ? 'enter' : ''} ${isInstalled(g) ? '' : 'notInstalled'}" data-id="${esc(g.id)}"
        role="option" aria-selected="false" title="${esc(g.name)}" style="--i:${Math.min(i, 14)}">
        <div class="cover">${artHtml(g, 'cover')}${g.favorite ? `<span class="fav" title="Favorito">${ico('starFill')}</span>` : ''}
          ${isInstalled(g) ? '' : '<span class="installBadge">Não instalado</span>'}</div>
        <div class="meta"><div class="name">${esc(g.name)}</div>
        <div class="sub">${sourceName(g.source)} · ${isInstalled(g) ? fmtHours(g.playtimeSeconds) : 'não instalado'}${fmtMinutes(g.accountPlaytimeMinutes) ? ` · ${fmtMinutes(g.accountPlaytimeMinutes)} na conta` : ''}${dlcList(g).length ? ` · +${dlcList(g).length} DLC${dlcList(g).length > 1 ? 's' : ''}` : ''}</div>
        </div>
      </article>`).join('')
      || `<p class="notice">${tab === 'favorite' ? 'Nenhum favorito ainda — aperte F num jogo para favoritar.' : 'Nenhum jogo encontrado com esse filtro.'}</p>`;
    wireCards($('grid'), 'grid');
  }
  paintSelection($('grid'));
  // Diagnóstico discreto: quantos jogos vieram de cada fonte.
  const c = state.sourceCounts || {};
  const breakdown = tab === 'library' && (c.steam || c.epic || c.outside)
    ? ` · Steam ${c.steam || 0} · Epic ${c.epic || 0} · conta ${c.account || 0} · fora das lojas ${c.outside || 0}`
    : '';
  $('gridCount').textContent =
    `${tab === 'favorite' ? 'Favoritos' : 'Biblioteca'} · ${list.length} ${list.length === 1 ? 'jogo' : 'jogos'}${breakdown}`;
}
async function toggleFav(id) { await adopt(await callApi('toggleFavorite', 'game:favorite', id)); }
async function setCover(id) {
  const res = await callApi(['setCover', 'setGameCover'], 'game:set-cover', id);
  if (res?.canceled) return;
  await adopt(res, 'Capa atualizada.');
}
function removeGame(g) {
  // Confirmação abre por cima (inclusive da página do jogo); se remover,
  // o jogo some do estado e a página fecha sozinha no próximo render.
  closeContextMenu();
  openConfirm({
    title: `Remover “${g.name}”?`,
    text: 'Ele sai da biblioteca do launcher e não volta na próxima atualização. Isso não desinstala o jogo do PC.',
    okLabel: 'Remover', danger: true, game: g,
    onOk: async () => {
      let res = await callApi(['removeGame', 'remove'], 'game:remove', g.id);
      if (res?.error && g.source === 'manual' && window.launcher?.removeManual) {
        res = await window.launcher.removeManual(g.id);
      }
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
            ${achIcon(x) ? `<img src="${esc(achIcon(x))}" alt="" loading="lazy" data-remove-on-error="1">`
              : `<span class="achIcoFallback" aria-hidden="true">${ico('trophy')}</span>`}
            <div><b>${esc(achName(x) || 'Conquista')}</b>
            ${achWhen(x) && fmtUnlockTime(achWhen(x)) ? `<p class="achWhen">${fmtUnlockTime(achWhen(x))}</p>` : ''}</div>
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
  const ok = await adopt(await callApi('fetchAchievements', 'game:achievements', id),
    'Conquistas atualizadas.');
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
  try {
    const res = await callApi('fetchAchievements', 'game:achievements', id);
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
// (quando houver); não feita = ícone cinza/apagado (iconGray se vier,
// senão o colorido dessaturado no CSS); oculta e não feita = mascarada
// como "Conquista oculta", sem nome nem descrição vazando.
function achItemHtml(x, full) {
  const done = achAchieved(x);
  const hiddenLocked = achHidden(x) && !done;
  const icon = done ? achIcon(x) : (achIconGray(x) || achIcon(x));
  const when = done ? fmtUnlockTime(achWhen(x)) : '';
  const pctRaw = Number(x.percent ?? x.globalPercent ?? x.unlockPercent);
  const pct = !hiddenLocked && Number.isFinite(pctRaw) && pctRaw > 0 && pctRaw <= 100
    ? pctRaw : null;
  return `<div class="${full ? 'achCard' : 'ach'} ${done ? 'unlocked' : 'locked'}">
    ${icon ? `<img src="${esc(icon)}" alt="" loading="lazy" data-remove-on-error="1">`
      : `<span class="achIcoFallback" aria-hidden="true">${ico(done ? 'trophy' : 'lock')}</span>`}
    <div><b>${esc(hiddenLocked ? 'Conquista oculta' : (achName(x) || 'Conquista'))}</b>
    ${hiddenLocked ? '<p>Desbloqueie para revelar esta conquista.</p>'
      : achDesc(x) ? `<p>${esc(achDesc(x))}</p>` : ''}
    ${when ? `<p class="achWhen">Desbloqueada em ${when}</p>` : ''}
    ${pct != null ? `<p class="achPct">${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% dos jogadores têm esta conquista</p>` : ''}</div></div>`;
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
    const whenMs = x => { const v = achWhen(x);
      return typeof v === 'number' ? v : (new Date(v).getTime() || 0); };
    const sorted = [...d.list].sort((x, y) =>
      Number(achAchieved(y)) - Number(achAchieved(x)) ||
      Number(achHidden(x) && !achAchieved(x)) - Number(achHidden(y) && !achAchieved(y)) ||
      whenMs(y) - whenMs(x));
    if (full) {
      // Total desconhecido: o cabeçalho já diz "X desbloqueadas".
      return `${reason}${d.total ? bar : ''}
        <div class="gpAchGrid">${sorted.map(x => achItemHtml(x, true)).join('')}</div>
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
      ? 'Ainda sem conquistas para este jogo. Clique em Atualizar conquistas para buscar na sua conta Steam — se o jogo não tiver conquistas, é isso mesmo.'
      : 'Conecte sua conta Steam nas configurações para ver as conquistas: é só clicar em Conectar e logar na página oficial da Steam, sem senha no launcher.';
  } else if (g.source === 'epic') {
    why = 'As conquistas da Epic você vê dentro do jogo, no overlay da Epic (Shift+F3). Aqui elas podem não aparecer automaticamente — clique em Atualizar conquistas para tentar buscar mesmo assim.';
  } else {
    why = 'Sem conquistas detectadas para este jogo ainda. Em jogos de fora das lojas, elas aparecem aqui se o emulador gravar os arquivos locais de conquistas no PC; sem emulador, pode não haver conquistas para mostrar.';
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
    g.lastFps?.avgFps ?? '', g.lastFps?.hasData ? 1 : 0,
    JSON.stringify(g.achievements || null), achError(g) || '',
    g.achievementsSummary?.unlocked ?? '', g.achievementsSummary?.total ?? '',
    dlcList(g).map(d => d.name).join(','),
    state.activeGameId || '', state.accounts?.steam?.connected ? 1 : 0].join('|');
  if (detailKey === lastDetailKey) return; // hover repetido não reconstrói
  lastDetailKey = detailKey;
  const running = state.activeGameId === g.id;
  const accHours = fmtMinutes(g.accountPlaytimeMinutes);
  d.innerHTML = `
    <h2>${esc(g.name)}</h2>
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
    const res = await callApi('launch', 'game:launch', id);
    if (await adopt(res)) toast('Abrindo o jogo… overlay de FPS no F9.');
  } catch (e) { toast(e.message || 'Não foi possível abrir o jogo.'); }
}
function confirmInstall(g) {
  closeContextMenu();
  openConfirm({
    title: `Instalar ${g.name}?`,
    text: `A instalação acontece na ${sourceName(g.source)}: o launcher abre a loja e você confirma por lá. Quando terminar, clique em Atualizar na Biblioteca.`,
    okLabel: `Instalar na ${sourceName(g.source)}`, game: g,
    onOk: () => installGame(g),
  });
}
async function installGame(g) {
  toast(`Pedindo a instalação de ${g.name} na ${sourceName(g.source)}…`);
  const res = await callApi(['installGame', 'install'], 'game:install', g.id);
  await adopt(res, res?.error ? null
    : 'Instalação iniciada na loja. Quando terminar, clique em Atualizar na Biblioteca.');
}
async function rescanLibrary() {
  toast('Procurando jogos instalados e nas contas…');
  let res = await callApi(['rescanLibrary', 'libraryRescan'], 'library:rescan');
  if (res?.error && window.launcher?.rescan) res = await window.launcher.rescan();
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
    const names = {
      'steam-connect': ['connectSteam', 'steamConnect'],
      'steam-disconnect': ['disconnectSteam', 'steamDisconnect'],
      'epic-connect': ['connectEpic', 'epicConnect'],
      'epic-disconnect': ['disconnectEpic', 'epicDisconnect'],
      sync: ['syncAccounts', 'syncAccount'],
    }[action];
    const channel = action === 'sync' ? 'account:sync' : `account:${action}`;
    const res = provider
      ? await callApi(names, channel, provider)
      : await callApi(names, channel);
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
      await adopt(await callApi('removeGameFolder', 'game:remove-folder',
        b.dataset.removeFolder));
    };
  });
}
async function addGameFolder() {
  toast('Escolha a pasta onde seus jogos estão…');
  const res = await callApi('addGameFolder', 'game:add-folder');
  if (await adopt(res)) {
    toast(`${state.games.length} jogo(s) na biblioteca.`);
  }
}
async function refresh(rescan) {
  if (rescan) return rescanLibrary();
  if (!window.launcher?.getState) return;
  state = await window.launcher.getState();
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
$('search').addEventListener('input', () => {
  if (gamePageId) leaveGamePage(); // buscar sai da página e mostra o resultado
  render();
});
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
window.addEventListener('resize', moveTabPill);
$('row').addEventListener('wheel', e => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { $('row').scrollLeft += e.deltaY; e.preventDefault(); }
}, { passive: false });
$('rescanBtn').onclick = rescanLibrary; // Atualizar mora na Biblioteca
if ($('addFolderBtn')) $('addFolderBtn').onclick = addGameFolder;
if ($('addFolderSettingsBtn')) $('addFolderSettingsBtn').onclick = addGameFolder;
$('addBtn').onclick = async () => { await adopt(await callApi('addManual', 'game:add-manual')); };
$('settingsBtn').onclick = async () => {
  $('settingsModal').hidden = false; renderAccounts(); renderGameFolders();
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
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  if (!$('settingsModal').hidden || !$('confirmModal').hidden) return;
  if (gamePageId) {
    // Na página: F favorita; Enter/setas são dos botões e da rolagem.
    if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) toggleFav(gamePageId);
    return;
  }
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
window.launcher?.onUpdate?.(() => refresh(false));
// Toast de conquista: método nomeado ou evento genérico, o que existir.
if (typeof window.launcher?.onAchievementUnlocked === 'function') {
  window.launcher.onAchievementUnlocked(achievementToast);
} else if (typeof window.api?.on === 'function') {
  window.api.on('achievement:unlocked', achievementToast);
} else if (typeof window.launcher?.on === 'function') {
  window.launcher.on('achievement:unlocked', achievementToast);
}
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
    <div class="ctxHead">${esc(g.name)}</div>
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
  const key = [g.id, g.name, g.favorite ? 1 : 0, isInstalled(g) ? 1 : 0,
    g.playtimeSeconds || 0, g.accountPlaytimeMinutes ?? '', g.sizeBytes || 0,
    g.logo || '', g.cover || '', artUrls(g, 'hero')[0] || '',
    g.description || g.shortDescription || '',
    JSON.stringify(g.lastSession || null),
    JSON.stringify(g.lastFps || null), JSON.stringify(g.achievements || null),
    g.achievementsSummary?.unlocked ?? '', g.achievementsSummary?.total ?? '',
    g.achievementsUnlocked ?? '', g.achievementsTotal ?? '',
    achError(g) || '', gamePageAchError,
    gamePageAchLoadingId === g.id ? 1 : 0,
    dlcs.map(x => `${x.name}:${x.installed}`).join(','),
    state.activeGameId || '', state.accounts?.steam?.connected ? 1 : 0,
    lastPlayedMs(g)].join('|');
  if (key === lastGamePageKey && !gamePageJustOpened) return;
  lastGamePageKey = key;
  const focusId = document.activeElement?.id || '';
  const accHours = fmtMinutes(g.accountPlaytimeMinutes);
  const running = state.activeGameId === g.id;
  const logo = g.logo || (g.logoCandidates || [])[0] || '';
  const desc = g.description || g.shortDescription || g.about || '';
  const genres = Array.isArray(g.genres) ? g.genres.join(' · ') : (g.genres || '');
  const release = g.releaseDate || g.releaseYear || '';
  const metaBits = [genres, g.developer, release].filter(Boolean);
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
        ${logo ? `<img class="gpLogo" id="gpLogo" src="${esc(logo)}" alt="${esc(g.name)}">`
               : `<h1 class="gpTitle">${esc(g.name)}</h1>`}
        <div class="badges"><span class="badge">${sourceName(g.source)}</span>
          ${isInstalled(g) ? '' : '<span class="badge warn">Não instalado</span>'}
          ${g.sizeBytes ? `<span class="badge">${(g.sizeBytes / 1e9).toFixed(1).replace('.', ',')} GB</span>` : ''}
          ${running ? '<span class="badge"><span class="liveDot"></span>em sessão</span>' : ''}
          ${metaBits.map(m => `<span class="badge">${esc(m)}</span>`).join('')}</div>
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
  const logoImg = $('gpLogo');
  if (logoImg) logoImg.onerror = () => {
    const h = document.createElement('h1');
    h.className = 'gpTitle'; h.textContent = g.name;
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
