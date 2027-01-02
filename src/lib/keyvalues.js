// Parser mínimo de Valve KeyValues (libraryfolders.vdf / appmanifest_*.acf)
const { str } = require('./text');
function tokenize(text) {
  const tokens = []; let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '/' && text[i+1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '{' || c === '}') { tokens.push(c); i++; continue; }
    if (c === '"') {
      let s = ''; i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < text.length) { const n = text[++i]; s += n === 'n' ? '\n' : n === 't' ? '\t' : n; i++; }
        else s += text[i++];
      }
      i++; tokens.push(s); continue;
    }
    let s = ''; while (i < text.length && !/[\s{}]/.test(text[i])) s += text[i++];
    tokens.push(s);
  }
  return tokens;
}
function parseKeyValues(text) {
  const tokens = tokenize(str(text)); let pos = 0;
  function parseBlock() {
    const obj = {};
    while (pos < tokens.length) {
      const key = tokens[pos++];
      if (key === '}') break;
      if (tokens[pos] === '{') { pos++; obj[key] = parseBlock(); }
      else obj[key] = tokens[pos++];
    }
    return obj;
  }
  return parseBlock();
}
module.exports = { parseKeyValues, tokenize };
