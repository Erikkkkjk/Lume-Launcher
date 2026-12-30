const $ = id => document.getElementById(id);
let state = { games: [], settings: {} };
let filter = 'all';
let selectedId = null;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sourceName = s => ({ steam: 'Steam', epic: 'Epic', manual: 'Manual' }[s] || s);
function fmtHours(sec) {
  if (!sec) return '0 h';
  const h = sec / 3600;
  return h < 1 ? `${Math.round(sec / 60)} min` : `${h.toFixed(h < 10 ? 1 : 0).replace('.', ',')} h`;
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; setTimeout(() => t.hidden = true, 4200); }
function visibleGames() {
  const q = $('search').value.trim().toLowerCase();
  let list = state.games.filter(g => !q || g.name.toLowerCase().includes(q));
  if (filter === 'favorite') list = list.filter(g => g.favorite);
  else if (filter === 'recent') list = [...list].sort((a, b) =>
    new Date(b.lastSession?.startedAt || (b.lastPlayedUnix ? b.lastPlayedUnix * 1000 : 0)) -
    new Date(a.lastSession?.startedAt || (a.lastPlayedUnix ? a.lastPlayedUnix * 1000 : 0)));
  else if (['steam', 'epic', 'manual'].includes(filter)) list = list.filter(g => g.source === filter);
  return list;
}
function selected() { return state.games.find(g => g.id === selectedId) || visibleGames()[0] || null; }
function coverHtml(g) {
  if (g.cover) return `<img src="${esc(g.cover)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'placeholder',innerHTML:'<b>🎮</b><span>${esc(g.name).replace(/'/g, '')}</span>'}))">`;
  return `<div class="placeholder"><b>🎮</b><span>${esc(g.name)}</span></div>`;
}
function render() {
  const list = visibleGames();
  if (!list.some(g => g.id === selectedId)) selectedId = list[0]?.id || null;
  const sel = selected();
  $('bg').style.backgroundImage = sel && (sel.hero || sel.header || sel.cover) ? `url("${sel.hero || sel.header || sel.cover}")` : '';
  $('empty').hidden = list.length > 0;
  $('row').innerHTML = list.map(g => `
    <article class="card ${g.id === selectedId ? 'selected' : ''}" data-id="${esc(g.id)}" role="option" aria-selected="${g.id === selectedId}" title="${esc(g.name)}">
      <div class="cover">${coverHtml(g)}${g.favorite ? '<span class="fav">★</span>' : ''}</div>
      <div class="meta"><div class="name">${esc(g.name)}</div><div class="sub">${sourceName(g.source)} · ${fmtHours(g.playtimeSeconds)} pelo launcher</div></div>
    </article>`).join('');
  document.querySelectorAll('.card').forEach(card => {
    card.addEventListener('mouseenter', () => select(card.dataset.id, false));
    card.addEventListener('click', () => select(card.dataset.id, true));
    card.addEventListener('dblclick', () => launch(card.dataset.id));
  });
  renderDetail(sel);
}
function select(id, scroll) {
  if (selectedId === id && !scroll) return;
  selectedId = id; render();
  const el = document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  if (el) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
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
  if (g.source !== 'steam') return '<p class="muted">Conquistas automáticas nesta versão: só Steam. Para Epic/manual, use os afazeres abaixo para acompanhar objetivos.</p>';
  if (!a) return `<p class="muted">Configure SteamID64 + chave da Steam Web API nas configurações e toque em atualizar. Sem senha, nunca.</p>
    <button id="achBtn">Atualizar conquistas</button>`;
  const pct = a.total ? Math.round(a.unlocked / a.total * 100) : 0;
  return `<p><strong>${a.unlocked}/${a.total}</strong> desbloqueadas (${pct}%)</p>
    <button id="achBtn">Atualizar conquistas</button>
    <div>${[...a.list].sort((x, y) => Number(y.achieved) - Number(x.achieved)).slice(0, 30).map(x => `
      <div class="ach ${x.achieved ? '' : 'locked'}">${x.icon || x.iconGray ? `<img src="${esc(x.achieved ? x.icon : (x.iconGray || x.icon))}" alt="">` : ''}
      <div><b>${x.achieved ? '🏆' : '🔒'} ${esc(x.name)}</b><p>${esc(x.description)}</p></div></div>`).join('')}</div>`;
}
function renderDetail(g) {
  const d = $('detail');
  if (!g) { d.innerHTML = '<h2>Biblioteca</h2><p class="muted">Nenhum jogo selecionado.</p>'; return; }
  const running = state.activeGameId === g.id;
  d.innerHTML = `
    <h2>${esc(g.name)}</h2>
    <div class="badges"><span class="badge">${sourceName(g.source)}</span>
      ${g.sizeBytes ? `<span class="badge">${(g.sizeBytes / 1e9).toFixed(1).replace('.', ',')} GB</span>` : ''}
      ${running ? '<span class="badge">▶ em sessão</span>' : ''}</div>
    <div class="playRow">
      <button class="primary" id="playBtn">${running ? 'Sessão em andamento…' : '▶ Jogar'}</button>
      <button id="favBtn" title="Favorito (F)">${g.favorite ? '★ Favorito' : '☆ Favoritar'}</button>
      ${g.source === 'manual' ? '<button id="removeBtn">Remover</button>' : ''}
    </div>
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
    <section class="box"><h3>🏆 Conquistas</h3><div id="achBox">${achievementsHtml(g)}</div></section>`;
  $('playBtn').onclick = () => launch(g.id);
  $('favBtn').onclick = async () => { state = await window.launcher.toggleFavorite(g.id); render(); };
  const rm = $('removeBtn'); if (rm) rm.onclick = async () => { state = await window.launcher.removeManual(g.id); selectedId = null; render(); toast('Jogo manual removido do launcher.'); };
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
document.querySelectorAll('#filters button').forEach(b => b.onclick = () => {
  filter = b.dataset.filter;
  document.querySelectorAll('#filters button').forEach(x => x.classList.toggle('active', x === b));
  render();
});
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
  const list = visibleGames(); const i = list.findIndex(g => g.id === selectedId);
  if (e.key === 'ArrowRight' && list[i + 1]) select(list[i + 1].id, true);
  else if (e.key === 'ArrowLeft' && list[i - 1]) select(list[i - 1].id, true);
  else if (e.key === 'Enter' && selected()) launch(selected().id);
  else if ((e.key === 'f' || e.key === 'F') && selected()) $('favBtn')?.click();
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
