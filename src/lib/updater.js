// Atualizador próprio do Lume Launcher.
//
// Em vez de depender de instalador/GitHub Releases, o launcher lê um
// manifesto JSON pequeno no repositório (update.json), baixa o pacote do
// app (app.asar) codificado em base64 (updates/app.asar.b64 — poucos KB,
// viaja como arquivo de texto), confere o SHA-256 e só então oferece a
// troca do resources/app.asar. Este módulo tem só a lógica pura (sem rede,
// sem Electron) para poder ser testado com `node --test`.
const crypto = require('crypto');
const zlib = require('zlib');
const { strTrim, str, lowerTrim, jsonParse } = require('./text');

const UPDATE_PACKAGE_PATH = 'updates/app.asar.b64';
const REPO = 'Erikkkkjk/Lume-Launcher';

// Espelhos de um arquivo do repositório, em ordem de tentativa. Se um
// domínio estiver barrado na rede/firewall do usuário, o próximo pode
// passar. O hash SHA-256 do manifesto continua sendo a garantia final,
// então um espelho desatualizado/adulterado nunca é aplicado.
function mirrorUrls(repoPath) {
  const clean = str(repoPath).replace(/^\/+/, '');
  const mirror = (label, url, headers = {}) => ({ label, url, headers });
  return [
    mirror('GitHub raw',
      `https://raw.githubusercontent.com/${REPO}/main/${clean}`),
    mirror('jsDelivr',
      `https://cdn.jsdelivr.net/gh/${REPO}@main/${clean}`),
    mirror('API do GitHub',
      `https://api.github.com/repos/${REPO}/contents/${clean}?ref=main`,
      { Accept: 'application/vnd.github.raw+json',
        'X-GitHub-Api-Version': '2022-11-28' }),
  ];
}

function manifestMirrorUrls() {
  return mirrorUrls('update.json');
}

// Para o pacote: os espelhos canônicos de main/updates/app.asar.b64
// vêm PRIMEIRO, mesmo se o manifesto apontar para outro lugar (ex.:
// asarUrl fixado num commit antigo, dessincronizado do sha256 — o
// hash descarta o que não confere e o próximo espelho é tentado). O
// endereço do manifesto entra por último, sem repetir URL.
function packageMirrorUrls(asarUrl) {
  const mirrors = [];
  const seen = new Set();
  const push = (label, url, headers = {}) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    mirrors.push({ label, url, headers });
  };
  for (const m of mirrorUrls(UPDATE_PACKAGE_PATH)) push(m.label, m.url, m.headers);
  push('endereço do manifesto', strTrim(asarUrl));
  return mirrors;
}

// Nome do payload baixado em userData/updates. NUNCA pode terminar em
// .asar: o Electron intercepta operações de fs em caminhos .asar como
// se fossem o pacote do app, e gravar/ler um arquivo solto com essa
// extensão lança "Invalid package <caminho>" (bug real da v0.3.2).
// O conteúdo é o asar novo, mas com extensão neutra; só o script
// externo de aplicação copia para resources\app.asar, já com o app
// fechado.
function payloadFileName(version) {
  const safe = String(version == null ? '' : version).replace(/[^0-9A-Za-z.-]/g, '');
  return `app-${safe || 'nova'}.bin`;
}

// Remove caminhos do usuário e URLs de um código de erro antes de ele
// aparecer na tela (print não pode vazar C:\Users\<nome>\...).
function sanitizeErrorCode(text) {
  return str(text)
    .replace(/[A-Za-z]:\\[^\s)'"]+/g, '<caminho>')
    .replace(/\/(?:home|Users|tmp|var|etc)\/[^\s)'"]+/g, '<caminho>')
    .replace(/https?:\/\/[^\s)'"]+/g, '<endereço>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

// Código curto e legível do erro, para aparecer nas configurações e o
// usuário poder mandar print útil (ex.: "HTTP 404", "ETIMEDOUT", "hash").
function describeUpdateError(err) {
  if (!err) return 'erro desconhecido';
  if (err.updateCode) return sanitizeErrorCode(err.updateCode) || 'erro desconhecido';
  const cause = err.cause && typeof err.cause === 'object' ? err.cause : null;
  const code = err.code || (cause && cause.code);
  if (code) return String(code);
  const name = err.name || '';
  if (name === 'TimeoutError' || name === 'AbortError') return 'tempo esgotado';
  const message = String(err.message || err);
  const http = message.match(/HTTP\s+(\d{3})/i);
  if (http) return `HTTP ${http[1]}`;
  if (/invalid package/i.test(message)) return 'pacote inválido';
  if (/manifesto/i.test(message)) return 'manifesto inválido';
  if (/JSON|Unexpected token/i.test(message)) return 'resposta inválida';
  if (/fetch failed/i.test(message)) return 'rede (fetch failed)';
  // Último recurso: primeira frase curta da mensagem, sem textão e sem
  // caminho do usuário.
  const short = sanitizeErrorCode(message.split('\n')[0]).slice(0, 60);
  return short || 'erro desconhecido';
}

function updateError(code, message) {
  const err = new Error(message || code);
  err.updateCode = code;
  return err;
}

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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('manifesto inválido');
  }
  const version = strTrim(raw.version).replace(/^v/, '');
  if (!parseVersion(version)) throw new Error('manifesto sem versão válida');
  const asarUrl = strTrim(raw.asarUrl);
  let url;
  try { url = new URL(asarUrl); } catch { throw new Error('manifesto sem asarUrl válida'); }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('asarUrl precisa ser https');
  }
  const sha256 = lowerTrim(raw.sha256);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('manifesto sem sha256 válido');
  const minVersion = raw.minVersion == null ? null
    : String(raw.minVersion).trim().replace(/^v/, '');
  if (minVersion !== null && !parseVersion(minVersion)) {
    throw new Error('manifesto: minVersion inválida');
  }
  // encoding: 'gzip' = pacote é gzip do asar em base64 (v0.3.3+);
  // ausente/'raw' = base64 do asar cru (formato antigo). Qualquer
  // outro valor é manifesto quebrado — nunca chutar o formato.
  if (raw.encoding != null && raw.encoding !== 'gzip' && raw.encoding !== 'raw') {
    throw new Error('manifesto com encoding desconhecido');
  }
  const encoding = raw.encoding === 'gzip' ? 'gzip' : 'raw';
  return {
    version,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : '',
    asarUrl,
    sha256,
    minVersion,
    encoding,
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

// Tenta cada espelho em ordem; `accept(texto)` valida/converte e pode
// lançar para passar ao próximo (manifesto inválido, hash divergente).
// Se todos falharem, o erro final traz um código curto por espelho
// (rótulo + código, sem caminho/URL) para o print do usuário.
function mirrorFailureError(failures, what) {
  const summary = failures.map(f => `${f.label}: ${f.code}`).join(' · ');
  const err = updateError(summary, `${what}: ${summary}`);
  err.failures = failures;
  return err;
}
async function tryMirrors(mirrors, fetchText, accept) {
  const failures = [];
  for (const mirror of mirrors) {
    try {
      return accept(await fetchText(mirror.url, mirror.headers), mirror);
    } catch (err) {
      failures.push({ label: mirror.label, code: describeUpdateError(err) });
    }
  }
  throw mirrorFailureError(failures, 'todos os espelhos falharam');
}

// Manifesto de TODOS os espelhos (em paralelo, arquivo pequeno): um
// espelho em cache pode servir manifesto velho ou quebrado enquanto
// outro já tem o novo — vale o válido de MAIOR versão (empate: o
// primeiro na ordem). Nenhum válido: erro com código por espelho.
async function collectManifests(mirrors, fetchText) {
  const settled = await Promise.all(mirrors.map(async mirror => {
    try {
      return { mirror, manifest: validateManifest(jsonParse(
        await fetchText(mirror.url, mirror.headers))) };
    } catch (err) {
      return { mirror, failure: { label: mirror.label,
        code: describeUpdateError(err) } };
    }
  }));
  const failures = settled.filter(s => s.failure).map(s => s.failure);
  let best = null;
  for (const s of settled) {
    if (s.manifest && (!best
        || compareVersions(s.manifest.version, best.version) > 0)) {
      best = s.manifest;
    }
  }
  if (!best) throw mirrorFailureError(failures, 'nenhum manifesto válido');
  return { manifest: best, failures };
}

// Pacote baixado (base64, talvez gzip) -> asar conferido. Hash
// divergente ou conteúdo ilegível lança com código curto: o chamador
// descarta este espelho e tenta o próximo, nunca aplica.
function decodePackage(text, manifest) {
  let buf = Buffer.from(str(text).replace(/\s+/g, ''), 'base64');
  if (manifest.encoding === 'gzip') {
    try { buf = zlib.gunzipSync(buf); }
    catch { throw updateError('pacote inválido', 'pacote gzip ilegível'); }
  }
  if (!buf.length) throw updateError('pacote inválido', 'pacote vazio');
  if (!verifySha256(buf, manifest.sha256)) {
    throw updateError('hash não confere',
      'pacote não confere com o SHA-256');
  }
  return buf;
}

// ---------- Aplicação da atualização (troca + relançamento) ----------
//
// Até a v0.4.2 a troca era um script PowerShell desacoplado sem log e sem
// confirmação de início: o app fechava e, se qualquer passo falhasse
// (script barrado, cópia travada, erro antes do relançamento), o launcher
// simplesmente não reabria e continuava na versão antiga, em silêncio
// (bug real relatado pelo Erik na v0.4.1).
//
// O aplicador novo é um arquivo .cmd (sem política de execução do
// PowerShell no caminho), lançado via `start` para nascer desacoplado do
// processo do app, e segue regras duras:
// - grava um marcador assim que começa (o app só fecha depois de ver o
//   marcador; se o aplicador nem iniciar, o app continua aberto e avisa);
// - espera o processo antigo encerrar de verdade (PID, com timeout);
// - copia payload -> resources\app.asar com backup e retentativas,
//   conferindo o tamanho final; se falhar, restaura o backup;
// - RELANÇA o executável no final em TODOS os caminhos (sucesso, falha de
//   cópia ou timeout) — nunca some;
// - grava log (update-log.txt) e resultado (update-result.json) na pasta
//   de dados; na próxima abertura o app lê o resultado e mostra o que
//   aconteceu nas configurações, em pt-BR.
//
// Todos os caminhos chegam por variáveis de ambiente (LU_*),
// sempre entre aspas no script, então espaços e caracteres especiais nos
// caminhos não quebram nada e nenhum caminho do usuário fica gravado no
// arquivo do script. Esta função é pura (só gera o texto) para ser
// testada sem Windows.
function buildApplyBatchScript() {
  return [
    '@echo off',
    'setlocal EnableExtensions',
    'set "LOG=%LU_LOG%"',
    '>>"%LOG%" echo inicio %LU_FROM%->%LU_TO%',
    'echo iniciado>"%LU_MARKER%"',
    'set /a W=0',
    ':w',
    'tasklist /FI "PID eq %LU_PID%" /NH 2>nul | findstr /R /C:" %LU_PID% " >nul',
    'if errorlevel 1 goto ex',
    'if %W% GEQ 90 goto wt',
    'ping -n 2 127.0.0.1 >nul',
    'set /a W+=1',
    'goto w',
    ':wt',
    '>>"%LOG%" echo timeout 90s; seguindo',
    'goto cp',
    ':ex',
    '>>"%LOG%" echo encerrado %W%s',
    ':cp',
    'set "B=%LU_TARGET%.bak"',
    'set /a T=0',
    'set "OK="',
    ':cl',
    'copy /Y "%LU_TARGET%" "%B%" >nul 2>>"%LOG%"',
    'if errorlevel 1 goto cf',
    'copy /Y "%LU_SOURCE%" "%LU_TARGET%" >nul 2>>"%LOG%"',
    'if errorlevel 1 goto cf',
    'for %%A in ("%LU_SOURCE%") do set "SS=%%~zA"',
    'for %%A in ("%LU_TARGET%") do set "DS=%%~zA"',
    'if not "%SS%"=="%DS%" goto cf',
    'set "OK=1"',
    'goto dc',
    ':cf',
    'set /a T+=1',
    'if %T% GEQ 30 goto dc',
    'ping -n 2 127.0.0.1 >nul',
    'goto cl',
    ':dc',
    'if defined OK goto ok',
    '>>"%LOG%" echo FALHA %T%x; restaurando o backup',
    'if exist "%B%" copy /Y "%B%" "%LU_TARGET%" >nul 2>>"%LOG%"',
    '>"%LU_RESULT%" echo {"status":"failed","from":"%LU_FROM%","to":"%LU_TO%","error":"copy-failed"}',
    'goto relaunch',
    ':ok',
    '>>"%LOG%" echo ok %T%x %DS%B',
    '>"%LU_RESULT%" echo {"status":"success","from":"%LU_FROM%","to":"%LU_TO%"}',
    ':relaunch',
    '>>"%LOG%" echo relancando',
    'start "" "%LU_EXE%"',
    'if errorlevel 1 >>"%LOG%" echo erro ao relancar',
    '',
  ].join('\r\n');
}

// Lê o update-result.json gravado pelo aplicador. Retorna null para
// qualquer coisa fora do formato (arquivo ausente, cortado, editado).
function parseUpdateResult(text) {
  let raw = null;
  try { raw = jsonParse(strTrim(text)); } catch { return null; }
  if (!raw || typeof raw !== 'object') return null;
  if (raw.status !== 'success' && raw.status !== 'failed') return null;
  const from = parseVersion(raw.from) ? String(raw.from) : null;
  const to = parseVersion(raw.to) ? String(raw.to) : null;
  if (!to) return null;
  return { status: raw.status, from, to, error: typeof raw.error === 'string' ? raw.error : '' };
}

// Mensagem em pt-BR para as configurações na primeira abertura depois de
// uma tentativa de atualização. `pending` é o registro que o app grava
// antes de fechar ({from,to}); se não há resultado do aplicador mas há
// pendência e a versão não mudou, o aplicador não concluiu — e o usuário
// fica sabendo, em vez de silêncio.
function startupUpdateMessage(result, pending, currentVersion) {
  const applied = `Atualização aplicada com sucesso: versão ${currentVersion}.`;
  if (result && result.status === 'success') {
    return compareVersions(currentVersion, result.to) >= 0
      ? applied
      : `Atualização p/ ${result.to} aplicada, mas abriu na ${currentVersion}. Verifique.`;
  }
  if (result && result.status === 'failed') {
    return `A atualização p/ ${result.to} não foi aplicada (versão ${currentVersion}). `
      + 'Motivo no log; verifique de novo.';
  }
  if (pending && parseVersion(pending.to)) {
    return compareVersions(currentVersion, pending.to) < 0
      ? `A atualização p/ ${pending.to} não foi concluída (versão ${currentVersion}). `
        + 'Verifique de novo; se repetir, use o instalador recente.'
      : applied;
  }
  return null;
}

module.exports = {
  UPDATE_PACKAGE_PATH,
  mirrorUrls,
  manifestMirrorUrls,
  packageMirrorUrls,
  payloadFileName,
  sanitizeErrorCode,
  describeUpdateError,
  updateError,
  parseVersion,
  compareVersions,
  sha256Hex,
  verifySha256,
  validateManifest,
  evaluateManifest,
  tryMirrors,
  collectManifests,
  decodePackage,
  buildApplyBatchScript,
  parseUpdateResult,
  startupUpdateMessage,
};
