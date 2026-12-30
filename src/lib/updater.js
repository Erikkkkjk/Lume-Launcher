// Atualizador próprio do Lume Launcher.
//
// Em vez de depender de instalador/GitHub Releases, o launcher lê um
// manifesto JSON pequeno no repositório (update.json), baixa o pacote do
// app (app.asar) codificado em base64 (updates/app.asar.b64 — poucos KB,
// viaja como arquivo de texto), confere o SHA-256 e só então oferece a
// troca do resources/app.asar. Este módulo tem só a lógica pura (sem rede,
// sem Electron) para poder ser testado com `node --test`.
const crypto = require('crypto');

const UPDATE_MANIFEST_URL =
  'https://raw.githubusercontent.com/Erikkkkjk/Lume-Launcher/main/update.json';

// "0.3.0" -> [0, 3, 0]; retorna null para qualquer formato inesperado.
function parseVersion(v) {
  const m = String(v == null ? '' : v).trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// -1 se a < b, 0 se iguais, 1 se a > b. Versões inválidas contam como 0.0.0.
function compareVersions(a, b) {
  const pa = parseVersion(a) || [0, 0, 0];
  const pb = parseVersion(b) || [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

// Comparação em tempo constante; hash esperado precisa ser hex de 64 chars.
function verifySha256(buffer, expectedHex) {
  const expected = String(expectedHex == null ? '' : expectedHex).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) return false;
  const actual = Buffer.from(sha256Hex(buffer), 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  return actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted);
}

// Valida e normaliza o manifesto baixado. Lança Error com mensagem curta
// se algo estiver fora do formato — o chamador trata como erro silencioso.
function validateManifest(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('manifesto inválido');
  const version = String(raw.version || '').trim();
  if (!parseVersion(version)) throw new Error('manifesto sem versão válida');
  const asarUrl = String(raw.asarUrl || '').trim();
  let url;
  try { url = new URL(asarUrl); } catch { throw new Error('manifesto sem asarUrl válida'); }
  if (url.protocol !== 'https:') throw new Error('asarUrl precisa ser https');
  const sha256 = String(raw.sha256 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('manifesto sem sha256 válido');
  const minVersion = raw.minVersion == null ? null : String(raw.minVersion).trim();
  if (minVersion !== null && !parseVersion(minVersion)) {
    throw new Error('manifesto com minVersion inválida');
  }
  return {
    version,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : '',
    asarUrl,
    sha256,
    minVersion,
  };
}

// Decide o que fazer com um manifesto já validado:
// - 'none'          -> já está na versão mais recente (ou manifesto é antigo)
// - 'update'        -> há versão nova e dá para aplicar trocando o asar
// - 'needs-full'    -> há versão nova, mas a atual é antiga demais para a
//                      troca de asar (abaixo de minVersion): baixar o ZIP
function evaluateManifest(currentVersion, manifest) {
  if (compareVersions(manifest.version, currentVersion) <= 0) return 'none';
  if (manifest.minVersion && compareVersions(currentVersion, manifest.minVersion) < 0) {
    return 'needs-full';
  }
  return 'update';
}

module.exports = {
  UPDATE_MANIFEST_URL,
  parseVersion,
  compareVersions,
  sha256Hex,
  verifySha256,
  validateManifest,
  evaluateManifest,
};
