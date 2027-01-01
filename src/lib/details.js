// Detalhes do jogo (v0.5.2): appdetails completo da Steam (descrição,
// screenshots, requisitos) p/ jogo de qualquer fonte — com appid usa
// direto; sem appid busca pelo nome (storesearch) e só aceita match
// forte (mesma régua da arte). Parsers puros + fetchJson injetado pelo
// main (fetchJson(url, opts, timeoutMs) -> {ok, status, json}); cache
// fica no main. Nada inventado: campo ausente vira ''/[]/null.
const { decodeHtmlEntities, stripHtmlTags, str, strTrim, asArray, errWith, numericAppid, enc, values, steamSearchUrl, steamAppDetailsUrl, num, txt, isArr, isObj, compactList, squashTrim } = require('./text');
const { cleanArtSearchName, bestOf } = require('./art');
const { steamAppData } = require('./games');

// HTML -> texto com quebras de parágrafo/lista preservadas.
const cleanText = html => compactList(decodeHtmlEntities(str(html)
  .replace(/<\s*(br|\/p|\/li|\/ul|\/div|\/h\d)\s*\/?>/gi, '\n')
  .replace(/<[^>]*>/g, ' '))
  .split('\n').map(squashTrim)).join('\n');

// "8 GB" / "512 MB" / "1,5 GB" -> GB (número) ou null.
function parseGB(text) {
  const m = str(text).match(/(\d+(?:[.,]\d+)?)\s*(GB|MB|TB)\b/i);
  if (!m) return null;
  const n = num(m[1].replace(',', '.'));
  return n * ({ MB: 1 / 1024, GB: 1, TB: 1024 })[m[2].toUpperCase()];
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
    if (num(v) > 0) return num(v);
  }
  let best = 0;
  for (const depot of values(data.depots || {})) {
    const pub = depot && depot.manifests && depot.manifests.public;
    const size = num(pub && (pub.size ?? pub.maxsize));
    if (size > best) best = size; // maior depot, sem somar idiomas/DLC
  }
  return best || null;
}
const names = list => compactList(asArray(list)
  .map(x => strTrim((x && (x.description ?? x)))));

// appdetails (sem filters) -> detalhes p/ a página do jogo, ou null se
// a Steam não confirmou o appid (success:false / sem data).
function parseSteamAppDetails(json, appid) {
  const id = strTrim(appid);
  const data = steamAppData(json, id);
  if (!data) return null;
  const req = (isObj(data.pc_requirements))
    ? data.pc_requirements : {};
  return {
    appid: txt(data.steam_appid || id),
    name: str(data.name),
    shortDescription: stripHtmlTags(data.short_description || ''),
    description: cleanText(data.detailed_description || data.about_the_game || ''),
    developers: names(data.developers),
    publishers: names(data.publishers),
    releaseDate: str((data.release_date && data.release_date.date)),
    genres: names(data.genres),
    categories: names(data.categories),
    screenshots: compactList(asArray(data.screenshots)
      .map(s => str((s && (s.path_full || s.path_thumbnail))))).slice(0, 12),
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
      if (!name) return fail('Steam não confirmou detalhes.');
    }
    if (!name) return fail('Sem nome/código Steam.');
    const search = await getJson(fetchJson,
      steamSearchUrl(cleanArtSearchName(name)));
    const items = (search && isArr(search.items)) ? search.items : [];
    const best = bestOf(items, name,
      it => it && numericAppid(it.id) && it.name
        && (!it.type || it.type === 'app') ? it.name : '',
      (it, score) => ({ id: txt(it.id), score }));
    if (!best) return fail('Não achei na Steam.');
    const details = await byAppid(best.id);
    return details ? { details, reason: null }
      : fail('Steam não confirmou detalhes.');
  } catch (e) {
    return fail(e && e.status
      ? `Steam: HTTP ${e.status}.`
      : 'Falha ao buscar detalhes.');
  }
}

module.exports = { parseSteamAppDetails, parseRequirementsText, fetchGameDetails };
