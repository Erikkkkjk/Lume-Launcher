// Detalhes do jogo (v0.5.2): appdetails completo da Steam (descrição,
// screenshots, requisitos) p/ jogo de qualquer fonte — com appid usa
// direto; sem appid busca pelo nome (storesearch) e só aceita match
// forte (mesma régua da arte). Parsers puros + fetchJson injetado pelo
// main (fetchJson(url, opts, timeoutMs) -> {ok, status, json}); cache
// fica no main. Nada inventado: campo ausente vira ''/[]/null.
const { decodeHtmlEntities, stripHtmlTags, str, strTrim, asArray, errWith, numericAppid, enc, values, steamSearchUrl, steamAppDetailsUrl } = require('./text');
const { cleanArtSearchName, nameMatchScore, NAME_MATCH_MIN } = require('./art');
const { steamAppData } = require('./games');

// HTML -> texto com quebras de parágrafo/lista preservadas.
const cleanText = html => decodeHtmlEntities(str(html)
  .replace(/<\s*(br|\/p|\/li|\/ul|\/div|\/h\d)\s*\/?>/gi, '\n')
  .replace(/<[^>]*>/g, ' '))
  .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');

// "8 GB" / "512 MB" / "1,5 GB" -> GB (número) ou null.
function parseGB(text) {
  const m = str(text).match(/(\d+(?:[.,]\d+)?)\s*(GB|MB|TB)\b/i);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  return m[2].toUpperCase() === 'MB' ? n / 1024
    : m[2].toUpperCase() === 'TB' ? n * 1024 : n;
}
const REQ_LABELS = [
  ['os', /^(os|so|sistema operacional|operating system)$/i],
  ['cpu', /^(processor|processador|cpu)$/i],
  ['ramGB', /^(memory|mem[óo]ria|ram)$/i],
  ['gpu', /^(graphics|placa de v[íi]deo|gpu|video card)$/i],
  ['storageGB', /^(storage|armazenamento|espa[çc]o( em disco| livre)?|hard drive|disco)$/i],
];
// HTML de pc_requirements (minimum/recommended) -> requisitos
// estruturados. Sem HTML útil devolve null (nunca chuta número).
function parseRequirementsText(html) {
  const raw = cleanText(html)
    .replace(/^(minimum|recommended|m[íi]nimos?|recomendados?)\s*:?\s*\n?/i, '').trim();
  if (!raw) return null;
  const out = { os: '', cpu: '', gpu: '', ramGB: null, storageGB: null, raw };
  for (const line of raw.split('\n')) {
    const m = line.match(/^([^:]{2,30}):\s*(.+)$/);
    if (!m) continue;
    const hit = REQ_LABELS.find(([, re]) => re.test(m[1].trim()));
    if (!hit) continue;
    const [key] = hit, val = m[2].trim();
    if (key === 'ramGB' || key === 'storageGB') out[key] = parseGB(val);
    else out[key] = val;
  }
  return out;
}
const EMPTY_REQ = () => ({ os: '', cpu: '', gpu: '', ramGB: null, storageGB: null, raw: '' });

// Tamanho de instalação: o appdetails público quase nunca traz; só usa
// se vier campo de tamanho/depot de verdade, senão null (a UI pode
// mostrar o storageGB dos requisitos como referência, sem fingir exato).
function parseSizeBytes(data) {
  for (const v of [data.sizeBytes, data.size_bytes, data.disk_size, data.install_size]) {
    if (Number(v) > 0) return Number(v);
  }
  let best = 0;
  for (const depot of values(data.depots || {})) {
    const pub = depot && depot.manifests && depot.manifests.public;
    const size = Number(pub && (pub.size ?? pub.maxsize));
    if (size > best) best = size; // maior depot, sem somar idiomas/DLC
  }
  return best || null;
}
const names = list => (asArray(list))
  .map(x => strTrim((x && (x.description ?? x)))).filter(Boolean);

// appdetails (sem filters) -> detalhes p/ a página do jogo, ou null se
// a Steam não confirmou o appid (success:false / sem data).
function parseSteamAppDetails(json, appid) {
  const id = strTrim(appid);
  const data = steamAppData(json, id);
  if (!data) return null;
  const req = (data.pc_requirements && typeof data.pc_requirements === 'object')
    ? data.pc_requirements : {};
  return {
    appid: String(data.steam_appid || id),
    name: str(data.name),
    shortDescription: stripHtmlTags(data.short_description || ''),
    description: cleanText(data.detailed_description || data.about_the_game || ''),
    developers: names(data.developers),
    publishers: names(data.publishers),
    releaseDate: str((data.release_date && data.release_date.date)),
    genres: names(data.genres),
    categories: names(data.categories),
    screenshots: (asArray(data.screenshots))
      .map(s => str((s && (s.path_full || s.path_thumbnail))))
      .filter(Boolean).slice(0, 12),
    header: str(data.header_image),
    background: str(data.background_raw || data.background),
    sizeBytes: parseSizeBytes(data),
    requirements: {
      minimum: parseRequirementsText(req.minimum) || EMPTY_REQ(),
      recommended: parseRequirementsText(req.recommended),
    },
  };
}

const appDetailsUrl = appid => steamAppDetailsUrl(appid);
async function getJson(fetchJson, url) {
  const r = await fetchJson(url, {}, 12000);
  if (!r || !r.ok) throw errWith('http', { status: r && r.status });
  return r.json;
}
// game: {appid?, name?} (jogo da biblioteca ou item do catálogo).
// Devolve sempre {details, reason}: details null + reason pt-BR quando
// não achou/não confirmou — a UI mostra o motivo, nunca detalhe falso.
async function fetchGameDetails(game, fetchJson) {
  const fail = reason => ({ details: null, reason });
  const byAppid = async appid => parseSteamAppDetails(
    await getJson(fetchJson, appDetailsUrl(appid)), appid);
  const appid = strTrim((game && game.appid));
  const name = strTrim((game && game.name));
  try {
    if (/^\d+$/.test(appid)) {
      const details = await byAppid(appid);
      if (details) return { details, reason: null };
      if (!name) return fail('A Steam não confirmou detalhes.');
    }
    if (!name) return fail('Sem nome/código da Steam p/ detalhes.');
    const search = await getJson(fetchJson,
      steamSearchUrl(cleanArtSearchName(name)));
    const items = (search && Array.isArray(search.items)) ? search.items : [];
    let best = null;
    for (const it of items) {
      if (!it || !numericAppid(it.id) || !it.name) continue;
      if (it.type && it.type !== 'app') continue;
      const score = nameMatchScore(name, it.name);
      if (!best || score > best.score) best = { id: String(it.id), score };
    }
    if (!best || best.score < NAME_MATCH_MIN) {
      return fail('Não achei esse jogo na Steam.');
    }
    const details = await byAppid(best.id);
    return details ? { details, reason: null }
      : fail('A Steam não confirmou detalhes.');
  } catch (e) {
    return fail(e && e.status
      ? `A Steam respondeu HTTP ${e.status}.`
      : 'Não consegui buscar detalhes agora.');
  }
}

module.exports = { parseSteamAppDetails, parseRequirementsText, fetchGameDetails };
