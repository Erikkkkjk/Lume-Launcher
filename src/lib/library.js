// Lógica pura de abas/filtros da biblioteca (usada pelo renderer via
// preload e testada em test/library.test.js).
// Abas: 'recent' (home estilo PS5), 'library' (grade com todos) e
// 'favorite' (grade). Filtros por loja só existem se houver jogo da loja.
const SOURCE_ORDER = ['steam', 'epic', 'manual'];
const SOURCE_NAMES = { steam: 'Steam', epic: 'Epic', manual: 'Fora das lojas' };

function availableSources(games) {
  const present = new Set((games || []).map(g => g.source));
  return SOURCE_ORDER.filter(s => present.has(s));
}
function lastPlayedAt(g) {
  const session = g && g.lastSession && g.lastSession.startedAt
    ? new Date(g.lastSession.startedAt).getTime() : 0;
  const steam = g && g.lastPlayedUnix ? g.lastPlayedUnix * 1000 : 0;
  return Math.max(session || 0, steam || 0);
}
// Recentes: SÓ jogos já jogados (sessão pelo launcher ou LastPlayed da
// Steam), mais recentes primeiro. Sem nenhum jogado, devolve a biblioteca
// inteira com fallback=true para a UI avisar discretamente — home vazia
// na primeira abertura seria pior que mostrar os jogos detectados.
function recentGames(games, limit = 12) {
  const played = (games || []).filter(g => lastPlayedAt(g) > 0)
    .sort((a, b) => lastPlayedAt(b) - lastPlayedAt(a));
  if (played.length) return { games: played.slice(0, limit), fallback: false };
  return { games: [...(games || [])].slice(0, limit), fallback: true };
}
function visibleGames(games, { tab = 'recent', source = 'all', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  let list = (games || []).filter(g => !q || g.name.toLowerCase().includes(q));
  let recentFallback = false;
  if (tab === 'favorite') list = list.filter(g => g.favorite);
  else if (tab === 'recent' && !q) {
    const r = recentGames(list);
    list = r.games; recentFallback = r.fallback;
  } else if (tab === 'recent' && q) {
    // Buscando na home: procura em tudo, ordenado por último jogado.
    list = [...list].sort((a, b) => lastPlayedAt(b) - lastPlayedAt(a));
  }
  if (source && source !== 'all') list = list.filter(g => g.source === source);
  return { games: list, recentFallback };
}
module.exports = { SOURCE_ORDER, SOURCE_NAMES, availableSources, lastPlayedAt, recentGames, visibleGames };
