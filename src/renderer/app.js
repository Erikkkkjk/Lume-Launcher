const $ = id => document.getElementById(id);
let state = { games: [], settings: {} };
let tab = 'recent';        // recent | library | favorite
let sourceFilter = 'all';  // all | steam | epic | manual (só fontes com jogo)
let selectedId = null;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sourceName = s => (window.lumeLibrary?.sourceNames || {})[s] || s;
function fmtHours(sec) {
  if (!sec) return '0 h';
  const h = sec / 3600;
  return h < 1 ? `${Math.round(sec / 60)} min` : `${h.toFixed(h < 10 ? 1 : 0).replace('.', ',')} h`;
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; setTimeout(() => t.hidden = true, 4200); }
function currentList() {
  return window.lumeLibrary.visibleGames(state.games,
    { tab, source: sourceFilter, query: $('search').value });
}
function selected() {
  const { games } = currentList();
  return games.find(g => g.id === selectedId) || games[0] || null;
}
// Arte com cadeia de fallback: capa -> header -> capsule -> placeholder
// com o nome. Nunca imagem quebrada.
function artUrls(g, kind) {
  const all = kind === 'tile'
    ? [g.cover, g.capsule, g.header, g.hero]
    : [g.cover, g.header, g.capsule, g.hero];
  return [...new Set(all.filter(Boolean))];
}
function placeholderHtml(g) {
  let hash = 0; for (const c of g.name) hash = (hash * 31 + c.charCodeAt(0)) % 360;
  return `<div class="placeholder" style="background:radial-gradient(circle at 30% 18%,hsl(${hash} 85% 62% / .5),transparent),linear-gradient(160deg,hsl(${hash} 55% 30%),#0d1026)"><b>🎮</b><span>${esc(g.name)}</span></div>`;
}
function artHtml(g, kind) {
  const urls = artUrls(g, kind);
  if (!urls.length) return placeholderHtml(g);
  return `<img src="${esc(urls[0])}" data-fallbacks="${esc(JSON.stringify(urls.slice(1)))}" data-name="${esc(g.name)}" alt="" loading="lazy">`;
}
// Listener global em captura: pega erro de imagem mesmo se ele disparar
// antes de qualquer wiring (capa quebrada nunca fica em branco).
document.addEventListener('error', e => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG' || img.dataset.fallbacks === undefined) return;
  let rest = [];
  try { rest = JSON.parse(img.dataset.fallbacks || '[]'); } catch {}
  if (rest.length) { img.dataset.fallbacks = JSON.stringify(rest.slice(1)); img.src = rest[0]; }
  else {
    const div = document.createElement('div');
    div.innerHTML = placeholderHtml({ name: img.dataset.name || 'Jogo' });
    img.replaceWith(div.firstElementChild);
  }
}, true);
function wireArtFallbacks() { /* fallback é global; mantido por clareza */ }
// Fundo hero nítido com fallback (hero -> capsule -> header -> capa).
let bgToken = 0;
function setBackground(g) {
  const token = ++bgToken;
  const urls = g ? [...new Set([g.hero, g.capsule, g.header, g.cover].filter(Boolean))] : [];
  if (!urls.length) { $('bg').style.backgroundImage = ''; return; }
  const tryNext = i => {
    if (token !== bgToken || i >= urls.length) return;
    const img = new Image();
    img.onload = () => { if (token === bgToken) $('bg').style.backgroundImage = `url("${urls[i]}")`; };
    img.onerror = () => tryNext(i + 1);
    img.src = urls[i];
  };
  tryNext(0);
}
function renderFilters() {
  const sources = window.lumeLibrary.availableSources(state.games);
  if (sourceFilter !== 'all' && !sources.includes(sourceFilter)) sourceFilter = 'all';
  // Filtro por loja só aparece se houver jogo daquela biblioteca — e só
  // faz sentido com mais de uma fonte presente.
  $('filters').innerHTML = sources.length > 1
    ? [`<button data-source="all" class="${sourceFilter === 'all' ? 'active' : ''}">Todas</button>`,
       ...sources.map(s => `<button data-source="${s}" class="${sourceFilter === s ? 'active' : ''}">${sourceName(s)}</button>`)].join('')
    : '';
  $('filters').querySelectorAll('button').forEach(b => b.onclick = () => {
    sourceFilter = b.dataset.source; render();
  });
}
function render() {
  renderFilters();
  document.querySelectorAll('#tabs button').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === tab));
  const { games: list, recentFallback } = currentList();
  if (!list.some(g => g.id === selectedId)) selectedId = list[0]?.id || null;
  const sel = selected();
  setBackground(sel);
  $('empty').hidden = state.games.length > 0;
  const isHome = tab === 'recent';
  $('homeView').hidden = !isHome;
  $('gridView').hidden = isHome;
  if (isHome) renderHome(list, sel, recentFallback);
  else renderGrid(list, sel);
}
function renderHome(list, sel, recentFallback) {
  $('recentNotice').hidden = !(recentFallback && list.length);
  $('row').innerHTML = list.map(g => `
    <article class="tile ${g.id === selectedId ? 'selected' : ''}" data-id="${esc(g.id)}"
      role="option" aria-selected="${g.id === selectedId}" title="${esc(g.name)}">
      ${artHtml(g, 'tile')}${g.favorite ? '<span class="fav">★</span>' : ''}
    </article>`).join('')
    || '<p class="notice">Nenhum jogo por aqui ainda.</p>';
  wireArtFallbacks($('row'));
  $('row').querySelectorAll('.tile').forEach(el => {
    el.addEventListener('mouseenter', () => select(el.dataset.id, false));
    el.addEventListener('click', () => select(el.dataset.id, true));
    el.addEventListener('dblclick', () => launch(el.dataset.id));
  });
  const hero = $('heroInfo');
  if (!sel) { hero.innerHTML = ''; renderDetail(null); return; }
  const running = state.activeGameId === sel.id;
  hero.innerHTML = `
    ${sel.logo ? `<img class="logoImg" src="${esc(sel.logo)}" alt="" onerror="this.remove()">` : ''}
    <h2>${esc(sel.name)}</h2>
    <p class="heroMeta">${sourceName(sel.source)}${sel.sizeBytes ? ` · ${(sel.sizeBytes / 1e9).toFixed(1).replace('.', ',')} GB` : ''}
      · ${fmtHours(sel.playtimeSeconds)} pelo launcher${sel.lastFps?.hasData ? ` · última sessão ${sel.lastFps.avgFps} FPS` : ''}</p>
    <div class="heroActions">
      <button class="primary" id="heroPlayBtn">${running ? 'Sessão em andamento…' : '▶ Jogar'}</button>
      <button id="heroFavBtn">${sel.favorite ? '★ Favorito' : '☆ Favoritar'}</button>
    </div>`;
  $('heroPlayBtn').onclick = () => launch(sel.id);
  $('heroFavBtn').onclick = () => toggleFav(sel.id);
  renderDetail(sel);
}
function renderGrid(list, sel) {
  $('grid').innerHTML = list.map(g => `
    <article class="gcard ${g.id === selectedId ? 'selected' : ''}" data-id="${esc(g.id)}"
      role="option" aria-selected="${g.id === selectedId}" title="${esc(g.name)}">
      <div class="cover">${artHtml(g, 'cover')}${g.favorite ? '<span class="fav">★</span>' : ''}</div>
      <div class="meta"><div class="name">${esc(g.name)}</div>
      <div class="sub">${sourceName(g.source)} · ${fmtHours(g.playtimeSeconds)} pelo launcher</div></div>
    </article>`).join('')
    || `<p class="notice">${tab === 'favorite' ? 'Nenhum favorito ainda — aperte F num jogo para favoritar.' : 'Nenhum jogo encontrado com esse filtro.'}</p>`;
  wireArtFallbacks($('grid'));
  $('grid').querySelectorAll('.gcard').forEach(el => {
    el.addEventListener('mouseenter', () => select(el.dataset.id, false));
    el.addEventListener('click', () => select(el.dataset.id, true));
    el.addEventListener('dblclick', () => launch(el.dataset.id));
  });
  const bar = $('gridBar');
  if (!sel) { bar.hidden = true; bar.innerHTML = ''; return; }
  const running = state.activeGameId === sel.id;
  bar.hidden = false;
  bar.innerHTML = `
    <span class="gbName">${esc(sel.name)}</span>
    <span class="muted">${sourceName(sel.source)} · ${fmtHours(sel.playtimeSeconds)} pelo launcher</span>
    <button class="primary" id="gridPlayBtn">${running ? 'Sessão em andamento…' : '▶ Jogar'}</button>
    <button id="gridFavBtn">${sel.favorite ? '★ Favorito' : '☆ Favoritar'}</button>
    ${sel.source === 'manual' ? '<button id="gridRemoveBtn">Remover</button>' : ''}`;
  $('gridPlayBtn').onclick = () => launch(sel.id);
  $('gridFavBtn').onclick = () => toggleFav(sel.id);
  const rm = $('gridRemoveBtn');
  if (rm) rm.onclick = () => removeManual(sel.id);
}
async function toggleFav(id) { state = await window.launcher.toggleFavorite(id); render(); }
async function removeManual(id) {
  state = await window.launcher.removeManual(id); selectedId = null; render();
  toast('Jogo removido do launcher.');
}
function select(id, scroll) {
  if (selectedId === id && !scroll) return;
  selectedId = id; render();
  const el = document.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (el) el.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
}
function fpsHtml(g) {
  const f = g.lastFps;
  if (!f) return '<p class="muted">Ainda sem sessão medida. Abra o jogo pelo launcher, jogue alguns minutos e feche o jogo.</p>';
  if (!f.hasData) return `<p><strong>Medição indisponível</strong> na última sessão.</p><p class="muted">${esc(f.error || '')}</p>
    <p class="muted">Dica: rode o launcher como administrador se o PresentMon não capturar, e prefira tela cheia sem bordas para o overlay F9 aparecer.</p>`;
  return `<div class="stats">
      <div class="stat"><b>${f.avgFps}</b><span>FPS médio</span></div>
      <div class="stat"><b>${f.onePercentLowFps}</b><span>1% low</span></div>
      <div class="stat"><b>${f.avgFrameMs} ms</b><span>quadro médio</span></div>
    </div>
    <p class="muted">${f.frameCount.toLocaleString('pt-BR')} quadros medidos · ${f.stutterCount} travadinhas detectadas</p>
    <ul>${(f.tips || []).map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
}
function achievementsHtml(g) {
  const a = g.achievements;
  if (g.source !== 'steam') return '<p class="muted">Conquistas automáticas nesta versão: só Steam. Para Epic/fora das lojas, use os afazeres para acompanhar objetivos.</p>';
  if (!a) return `<p class="muted">Configure SteamID64 + chave da Steam Web API nas configurações e toque em atualizar. Sem senha, nunca.</p>
    <button id="achBtn">Atualizar conquistas</button>`;
  const pct = a.total ? Math.round(a.unlocked / a.total * 100) : 0;
  return `<p><strong>${a.unlocked}/${a.total}</strong> desbloqueadas (${pct}%)</p>
    <button id="achBtn">Atualizar conquistas</button>
    <div>${[...a.list].sort((x, y) => Number(y.achieved) - Number(x.achieved)).slice(0, 30).map(x => `
      <div class="ach ${x.achieved ? '' : 'locked'}">${x.icon || x.iconGray ? `<img src="${esc(x.achieved ? x.icon : (x.iconGray || x.icon))}" alt="">` : ''}
      <div><b>${x.achieved ? '🏆' : '🔒'} ${esc(x.name)}</b><p>${esc(x.description)}</p></div></div>`).join('')}</div>`;
}
// Painel de detalhes: SÓ na home/Recentes.
function renderDetail(g) {
  const d = $('detail');
  if (!g) { d.innerHTML = '<h2>Recentes</h2><p class="muted">Nenhum jogo selecionado.</p>'; return; }
  const running = state.activeGameId === g.id;
  d.innerHTML = `
    <h2>${esc(g.name)}</h2>
    <div class="badges"><span class="badge">${sourceName(g.source)}</span>
      ${g.sizeBytes ? `<span class="badge">${(g.sizeBytes / 1e9).toFixed(1).replace('.', ',')} GB</span>` : ''}
      ${running ? '<span class="badge">▶ em sessão</span>' : ''}</div>
    <div class="stats">
      <div class="stat"><b>${fmtHours(g.playtimeSeconds)}</b><span>tempo pelo launcher</span></div>
      <div class="stat"><b>${g.lastFps?.hasData ? g.lastFps.avgFps + ' FPS' : '—'}</b><span>última sessão</span></div>
      <div class="stat"><b>${g.achievements ? `${g.achievements.unlocked}/${g.achievements.total}` : '—'}</b><span>conquistas</span></div>
    </div>
    <section class="box"><h3>📋 Afazeres desta sessão</h3>
      <div id="todos">${g.todos.map((t, i) => `<div class="todo ${t.done ? 'done' : ''}">
        <input type="checkbox" data-i="${i}" ${t.done ? 'checked' : ''}><span>${esc(t.text)}</span>
        <button data-del="${i}" aria-label="Apagar afazer">×</button></div>`).join('') || '<p class="muted">Nada anotado ainda. Ex.: “terminar a missão X”, “farmar o item Y”.</p>'}</div>
      <form class="addTodo" id="todoForm"><input id="todoInput" maxlength="200" placeholder="Novo afazer para este jogo…"><button class="primary">Adicionar</button></form>
    </section>
    <section class="box"><h3>📊 FPS da última sessão</h3>${fpsHtml(g)}</section>
    <section class="box"><h3>🏆 Conquistas</h3><div id="achBox">${achievementsHtml(g)}</div></section>
    ${g.source === 'manual' ? '<section class="box"><button id="removeBtn">Remover do launcher</button></section>' : ''}`;
  const rm = $('removeBtn'); if (rm) rm.onclick = () => removeManual(g.id);
  $('todoForm').onsubmit = async e => {
    e.preventDefault();
    const text = $('todoInput').value.trim(); if (!text) return;
    state = await window.launcher.setTodos(g.id, [...g.todos, { text, done: false }]); render();
  };
  d.querySelectorAll('#todos input[type=checkbox]').forEach(cb => cb.onchange = async () => {
    const todos = g.todos.map((t, i) => i === Number(cb.dataset.i) ? { ...t, done: cb.checked } : t);
    state = await window.launcher.setTodos(g.id, todos); render();
  });
  d.querySelectorAll('[data-del]').forEach(btn => btn.onclick = async () => {
    state = await window.launcher.setTodos(g.id, g.todos.filter((_, i) => i !== Number(btn.dataset.del))); render();
  });
  const ach = $('achBtn');
  if (ach) ach.onclick = async () => {
    ach.disabled = true; ach.textContent = 'Buscando na Steam…';
    const res = await window.launcher.fetchAchievements(g.id);
    if (res && res.error) toast(res.error);
    state = await window.launcher.getState(); render();
  };
}
async function launch(id) {
  try { state = await window.launcher.launch(id); render(); toast('Abrindo o jogo… overlay de FPS no F9.'); }
  catch (e) { toast(e.message || 'Não foi possível abrir o jogo.'); }
}
async function refresh(rescan) {
  state = rescan ? await window.launcher.rescan() : await window.launcher.getState();
  render();
}
$('search').addEventListener('input', render);
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  tab = b.dataset.tab; render();
});
$('row').addEventListener('wheel', e => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { $('row').scrollLeft += e.deltaY; e.preventDefault(); }
}, { passive: false });
$('rescanBtn').onclick = async () => { toast('Procurando jogos na Steam e na Epic…'); await refresh(true); toast(`${state.games.length} jogo(s) na biblioteca.`); };
$('addBtn').onclick = async () => { state = await window.launcher.addManual(); render(); };
$('overlayBtn').onclick = () => window.launcher.toggleOverlay();
$('settingsBtn').onclick = () => { $('steamId').value = state.settings.steamId || ''; $('settingsModal').hidden = false; };
$('closeSettingsBtn').onclick = () => $('settingsModal').hidden = true;
$('saveSettingsBtn').onclick = async () => {
  state = await window.launcher.saveSettings({ steamId: $('steamId').value, steamApiKey: $('steamKey').value });
  $('steamKey').value = ''; $('settingsModal').hidden = true; render(); toast('Configurações salvas neste PC.');
};
$('clearKeyBtn').onclick = async () => { state = await window.launcher.saveSettings({ clearSteamApiKey: true }); toast('Chave apagada.'); };
document.addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const { games: list } = currentList();
  const i = list.findIndex(g => g.id === selectedId);
  const cols = tab === 'recent' ? 1
    : Math.max(1, Math.floor(($('grid').clientWidth - 20) / 188));
  if (e.key === 'ArrowRight' && list[i + 1]) select(list[i + 1].id, true);
  else if (e.key === 'ArrowLeft' && list[i - 1]) select(list[i - 1].id, true);
  else if (e.key === 'ArrowDown' && tab !== 'recent' && list[i + cols]) select(list[i + cols].id, true);
  else if (e.key === 'ArrowUp' && tab !== 'recent' && list[i - cols]) select(list[i - cols].id, true);
  else if (e.key === 'Enter' && selected()) launch(selected().id);
  else if ((e.key === 'f' || e.key === 'F') && selected()) toggleFav(selected().id);
});
// ---------- Atualização automática ----------
let updateDismissedFor = null;
function renderUpdate(u) {
  if (!u) return;
  $('appVersion').textContent = u.currentVersion || '…';
  $('updateStatusText').textContent = u.message ||
    'O launcher verifica atualizações ao abrir e baixa em segundo plano.';
  const ready = u.status === 'downloaded';
  $('installUpdateBtn').hidden = !ready;
  $('checkUpdateBtn').disabled = ['checking', 'downloading'].includes(u.status);
  const showBanner = ['available', 'downloading', 'downloaded'].includes(u.status)
    && updateDismissedFor !== u.availableVersion;
  $('updateBanner').hidden = !showBanner;
  if (showBanner) {
    $('updateBannerText').textContent = ready
      ? `✨ Atualização baixada: versão ${u.availableVersion} pronta.${u.notes ? ` ${u.notes}` : ''}`
      : `⬇️ ${u.message}`;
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
window.launcher.onUpdateStatus(renderUpdate);
window.launcher.getUpdate().then(renderUpdate).catch(() => {});

window.launcher.onUpdate(() => refresh(false));
refresh(false);
