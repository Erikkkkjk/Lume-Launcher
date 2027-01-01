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
const num = Number;
const txt = String;
const isArr = Array.isArray;
const isNan = Number.isNaN;
const jsonStr = JSON.stringify;
const { fromEntries } = Object;
function isObj(v) { return bool(v) && typeof v === 'object'; }
function isStr(v) { return typeof v === 'string'; }
// Colapsa espaços (com/sem trim) — padrão repetido nos parsers.
const squash = v => str(v).replace(/\s+/g, ' ');
const squashTrim = v => squash(v).trim();
const unique = list => [...new Set(list)];
// Copia campos nomeados de src (com transform opcional); sem transform,
// campo vazio vira '' — padrão `x: src.x || ''` repetido nas libs.
const pick = (src, names, fn) => fromEntries(
  (isArr(names) ? names : names.split(' '))
    .map(k => [k, fn ? fn(src && src[k]) : (src && src[k]) || '']));
// URLs exatas de arte Steam conhecidas (cache/meta/knownArt).
const KNOWN_ART = 'tinyImage headerImage capsuleImage capsuleImageV5 iconUrl'.split(' ');
const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');
const byStr = (a, b) => a.localeCompare(b, 'pt-BR');
const HOUR = 36e5;
// Linhas de um stream de processo filho (métricas/PresentMon).
function onLines(stream, fn) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/); buffer = lines.pop();
    fn(lines);
  });
}
// stderr de processo filho guardado só pelo rabo (diagnóstico).
function stderrTail(child, cap) {
  let text = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => { text = (text + d).slice(-cap); });
  return () => text;
}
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
// JSON embutido em página (var rgGames = [...]): acha pelo regex do
// nome, extrai balanceado e parseia; null se não houver/ilegível.
function embeddedJson(text, re) {
  const m = str(text).match(re);
  if (!m) return null;
  try { return jsonParse(extractBalancedJson(text, m.index + m[0].length - 1)); }
  catch { return null; }
}
// Sigla pelas iniciais do nome normalizado ("zenless zone zero" -> "zzz").
const nameInitials = normalized => compactList(normalized.split(' '))
  .map(w => (/^\d+$/.test(w) ? w : w[0])).join('');
// Linhas .achieveRow de página de conquistas: [{tag, chunk}] em ordem.
function achieveRows(text, extraClass = '') {
  const rowRe = new RegExp('<div[^>]*class\\s*=\\s*["\'][^"\']*\\b(?:achieveRow'
    + extraClass + ')\\b[^"\']*["\'][^>]*>', 'gi');
  const starts = [];
  let m;
  while ((m = rowRe.exec(text))) starts.push({ index: m.index, tag: m[0] });
  return starts.map((s, i) => ({ tag: s.tag,
    chunk: text.slice(s.index,
      i + 1 < starts.length ? starts[i + 1].index : undefined) }));
}
// Texto limpo do 1º grupo de um regex num trecho HTML ('' se não casar).
const grabText = (chunk, re) => stripHtmlTags((chunk.match(re) || [])[1]);
const GRAY_ICON = /_gray(\.[a-z0-9]+)(\?.*)?$/i;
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
module.exports = { num, txt, isArr, isNan, jsonStr, fromEntries, isObj, isStr, squash, squashTrim, decodeHtmlEntities, stripHtmlTags, str, lower, strTrim, lowerTrim, asArray, nowMs, isoNow, numericAppid, chunk, uniqueCI, extractBalancedJson, embeddedJson, nameInitials, achieveRows, grabText, GRAY_ICON, direntName, listDirSafe, blankArt, errWith, singleFlight, inBatches, KEPT_LIBRARY, winJoin, winBase, winDir, enc, jsonParse, max, min, round, floor, isFn, compactList, fillEmptyFields, ART_FIELDS, bool, fin, unique, keys, values, entries, assign, exeSet, STEAM_STORE, STEAM_COMMUNITY, steamSearchUrl, steamAppDetailsUrl, pick, KNOWN_ART, byName, byStr, HOUR, onLines, stderrTail };
