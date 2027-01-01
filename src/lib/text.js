const path = require('path');
// Texto de páginas das lojas: entidades HTML e remoção de tags.
// Compartilhado por accounts/achievements/art (antes cada um tinha a
// sua cópia quase igual viajando no pacote).
// Os ajudantes curtos abaixo existem p/ o pacote caber no limite de
// envio da atualização leve: cada padrão repetido centenas de vezes
// (String(x || ''), Array.isArray(x) ? x : [], Date.now()) vira uma
// chamada só, com a mesma semântica dos trechos que substituem.
function str(v) { return String(v || ''); }
function lower(v) { return str(v).toLowerCase(); }
function strTrim(v) { return str(v).trim(); }
function lowerTrim(v) { return str(v).trim().toLowerCase(); }
function asArray(v) { return Array.isArray(v) ? v : []; }
function nowMs() { return Date.now(); }
function isoNow() { return new Date().toISOString(); }
// Aliases curtos de funções repetidas (mesma função, nome menor no pacote).
const winJoin = path.win32.join;
const winBase = path.win32.basename;
const winDir = path.win32.dirname;
const enc = encodeURIComponent;
const jsonParse = JSON.parse;
const { max, min, round, floor } = Math;
function isFn(v) { return typeof v === 'function'; }
// Apelidos curtos p/ chamadas repetidas (mesma semântica, menos bytes).
const bool = Boolean;
const fin = Number.isFinite;
const unique = list => [...new Set(list)];
const { keys, values, entries, assign } = Object;
// Lista 'a|b|c' de exes -> Set com '.exe' em cada nome.
const exeSet = list => new Set(list.split('|').map(n => n + '.exe'));
// Bases da Steam + URLs repetidas da loja (busca/detalhes).
const STEAM_STORE = 'https://store.steampowered.com';
const STEAM_COMMUNITY = 'https://steamcommunity.com';
const steamSearchUrl = term =>
  `${STEAM_STORE}/api/storesearch/?term=${enc(term)}&l=portuguese&cc=BR`;
const steamAppDetailsUrl = (appids, filters) =>
  `${STEAM_STORE}/api/appdetails?appids=${appids}`
  + `${filters ? `&filters=${filters}` : ''}&cc=br&l=portuguese`;
function compactList(list) { return list.filter(Boolean); }
// Completa campos vazios de `out` com os de `other` (mesmo jogo vindo
// de duas fontes/syncs): arte, identidade etc. não regridem.
// Campos de arte do jogo (URL + cadeia de candidatas por tipo).
const ART_FIELDS = ('cover header hero capsule logo icon coverCandidates '
  + 'heroCandidates headerCandidates logoCandidates iconCandidates').split(' ');
function fillEmptyFields(out, other, fields) {
  for (const f of fields) {
    if ((!out[f] || (Array.isArray(out[f]) && !out[f].length)) && other[f]) {
      out[f] = other[f];
    }
  }
  return out;
}
// Sufixo das mensagens de erro de sync: a biblioteca salva nunca some.
const KEPT_LIBRARY = ' Sua biblioteca salva foi mantida.';
// Appid numérico como string, ou '' (padrão repetido em main/libs).
function numericAppid(v) { return /^\d+$/.test(str(v)) ? String(v) : ''; }
// Lotes de tamanho fixo (sync/catálogo buscados em lotes).
function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
// Dedupe sem diferenciar maiúsculas, mantendo a 1ª grafia (caminhos
// do Windows): substitui o padrão Set(minúsculas).map(find) repetido.
function uniqueCI(list) {
  const seen = new Set(), out = [];
  for (const v of list || []) {
    const k = String(v).toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(v); }
  }
  return out;
}
// JSON balanceado a partir do índice de '[' ou '{' (tolerante a
// strings com chaves/escapes): devolve o texto ou ''. Era copiado em
// accounts (rgGames) e achievements (gameAchievements do Hydra).
function extractBalancedJson(text, start) {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') {
      depth--; if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return '';
}
// Entrada de readdirSync com withFileTypes (ou string, nos fakes).
function direntName(e) { return typeof e === 'string' ? e : e && e.name; }
function listDirSafe(fsImpl, dir) {
  try { return asArray(fsImpl.readdirSync(dir, { withFileTypes: true })); }
  catch { return []; }
}
// Campos de arte vazios no formato do jogo (capa/header/hero/... +
// cadeias de candidatas), p/ candidato sem arte ainda.
function blankArt() {
  return { cover: '', header: '', hero: '', capsule: '', logo: '', icon: '',
    coverCandidates: [], heroCandidates: [], headerCandidates: [],
    logoCandidates: [], iconCandidates: [] };
}
// Error com campos extras (status/phase/json) p/ classificação acima.
function errWith(message, props) {
  return Object.assign(new Error(message), props);
}
// Uma execução por vez: chamadas simultâneas dividem a mesma promise
// (sync/connect das contas não rodam em dobro).
function singleFlight(fn) {
  let p = null;
  return () => p || (p = fn().finally(() => { p = null; }));
}
// Roda fn em lotes de 6, esperando cada lote (buscas de arte/meta sem
// martelar as lojas nem travar a biblioteca inteira num erro só).
async function inBatches(list, fn) {
  for (const batch of chunk(list, 6)) {
    await Promise.allSettled(batch.map(fn));
  }
}
function decodeHtmlEntities(s) {
  return str(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&');
}
function stripHtmlTags(s) {
  return decodeHtmlEntities(str(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}
module.exports = { decodeHtmlEntities, stripHtmlTags, str, lower, strTrim, lowerTrim, asArray, nowMs, isoNow, numericAppid, chunk, uniqueCI, extractBalancedJson, direntName, listDirSafe, blankArt, errWith, singleFlight, inBatches, KEPT_LIBRARY, winJoin, winBase, winDir, enc, jsonParse, max, min, round, floor, isFn, compactList, fillEmptyFields, ART_FIELDS, bool, fin, unique, keys, values, entries, assign, exeSet, STEAM_STORE, STEAM_COMMUNITY, steamSearchUrl, steamAppDetailsUrl };
