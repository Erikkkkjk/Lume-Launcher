// Lógica pura de abas/filtros da biblioteca (usada pelo renderer via
// preload e testada em test/library.test.js).
// Abas: 'recent' (home estilo PS5), 'library' (grade com todos) e
// 'favorite' (grade). Filtros por loja só existem se houver jogo da loja.
const { lowerTrim, strTrim, lower, max, bool, keys, num, isObj } = require('./text');
const SOURCE_ORDER = 'steam epic scan manual'.split(' ');
const SOURCE_NAMES = { steam: 'Steam', epic: 'Epic', scan: 'Fora das lojas', manual: 'Fora das lojas' };

// DLC confirmado: tipo vindo da loja (appdetails type=dlc, catálogo
// Epic addons/dlc, manifesto com jogo base) ou appid pai diferente do
// próprio. Nome parecido NÃO confirma nada: "Hades II" e expansões
// standalone continuam jogos na grade.
function isConfirmedDlc(g) {
  if (!g) return false;
  if (g.isDlc === true) return true;
  const type = lower(g.type || g.appType);
  if (type === 'dlc' || type === 'addon') return true;
  const parent = strTrim(g.parentAppid || g.fullgameAppid || g.parentId);
  const own = strTrim(g.appid);
  return bool(parent && parent !== own);
}
// Separa DLCs da grade e anexa cada um ao jogo base (dlcs: [...] nos
// detalhes). DLC órfão (base não está na biblioteca) também sai da
// grade e volta em `dlcs` p/ o main guardar/mostrar onde quiser.
function groupDlcs(games) {
  const bases = [], dlcs = [];
  for (const g of games || []) {
    if (g) (isConfirmedDlc(g) ? dlcs : bases).push(g);
  }
  const byKey = new Map();
  for (const b of bases) {
    byKey.set(b.id, b);
    if (b.appid) byKey.set(`appid:${b.appid}`, b);
    if (b.catalogItemId) byKey.set(`catalog:${b.catalogItemId}`, b);
  }
  const attached = new Map();
  const orphans = [];
  for (const d of dlcs) {
    const parent = strTrim(d.parentAppid || d.fullgameAppid);
    const base = byKey.get(d.parentId)
      || (parent && byKey.get(`appid:${parent}`))
      || (d.parentCatalogItemId && byKey.get(`catalog:${d.parentCatalogItemId}`))
      || null;
    if (!base) { orphans.push(d); continue; }
    if (!attached.has(base.id)) attached.set(base.id, []);
    attached.get(base.id).push(d);
  }
  const outGames = bases.map(b => attached.has(b.id)
    ? { ...b, dlcs: [...(b.dlcs || []), ...attached.get(b.id)] }
    : b);
  return { games: outGames, dlcs: orphans, attachedCount: dlcs.length - orphans.length };
}

function availableSources(games) {
  const present = new Set((games || []).filter(g => !isConfirmedDlc(g)).map(g => g.source));
  return SOURCE_ORDER.filter(s => present.has(s));
}
function lastPlayedAt(g) {
  const session = g && g.lastSession && g.lastSession.startedAt
    ? new Date(g.lastSession.startedAt).getTime() : 0;
  const steam = g && g.lastPlayedUnix ? g.lastPlayedUnix * 1000 : 0;
  return max(session || 0, steam || 0);
}
// Recentes: SÓ jogos já jogados (sessão pelo launcher ou LastPlayed da
// Steam), mais recentes primeiro. Sem nenhum jogado, devolve a biblioteca
// inteira com fallback=true para a UI avisar discretamente — home vazia
// na primeira abertura seria pior que mostrar os jogos detectados.
function recentGames(games, limit = 12) {
  const base = (games || []).filter(g => !isConfirmedDlc(g));
  const played = base.map(g => [lastPlayedAt(g), g])
    .filter(([at]) => at > 0).sort((a, b) => b[0] - a[0]).map(([, g]) => g);
  if (played.length) return { games: played.slice(0, limit), fallback: false };
  return { games: [...base].slice(0, limit), fallback: true };
}
function visibleGames(games, { tab = 'recent', source = 'all', query = '' } = {}) {
  const q = lowerTrim(query);
  // DLC confirmado nunca entra na grade (vai p/ detalhes do base via
  // groupDlcs no main; aqui é a segunda trava).
  const grouped = groupDlcs(games || []).games;
  let list = grouped.filter(g => !q || g.name.toLowerCase().includes(q));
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
// Comportamento (item 10): padrões e validação num lugar só. Sem base,
// normaliza o que veio do disco (minimizar só desliga com false
// explícito); com base (salvar pela tela), só booleanos sobrescrevem e
// chave desconhecida é ignorada — nada técnico vaza p/ o disco.
const SETTINGS_DEFAULTS = { minimizeOnLaunch: true, closeToTray: false, openAtLogin: false };
function normalizeSettings(input, base = null) {
  const s = isObj(input) ? input : {};
  if (base) {
    const next = { ...SETTINGS_DEFAULTS, ...base };
    for (const k of keys(SETTINGS_DEFAULTS)) {
      if (typeof s[k] === 'boolean') next[k] = s[k];
    }
    return next;
  }
  return { minimizeOnLaunch: s.minimizeOnLaunch !== false,
    closeToTray: bool(s.closeToTray), openAtLogin: bool(s.openAtLogin) };
}
module.exports = { SOURCE_ORDER, SOURCE_NAMES, availableSources, lastPlayedAt,
  recentGames, visibleGames, isConfirmedDlc, groupDlcs,
  SETTINGS_DEFAULTS, normalizeSettings };
