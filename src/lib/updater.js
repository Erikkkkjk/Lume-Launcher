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
const UPDATE_PACKAGE_PATH = 'updates/app.asar.b64';
const REPO_OWNER = 'Erikkkkjk';
const REPO_NAME = 'Lume-Launcher';
const REPO_BRANCH = 'main';

// Espelhos de um arquivo do repositório, em ordem de tentativa. Se um
// domínio estiver barrado na rede/firewall do usuário, o próximo pode
// passar. O hash SHA-256 do manifesto continua sendo a garantia final,
// então um espelho desatualizado/adulterado nunca é aplicado.
function mirrorUrls(repoPath) {
  const clean = String(repoPath || '').replace(/^\/+/, '');
  return [
    {
      label: 'GitHub raw',
      url: `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${REPO_BRANCH}/${clean}`,
      headers: {},
    },
    {
      label: 'jsDelivr',
      url: `https://cdn.jsdelivr.net/gh/${REPO_OWNER}/${REPO_NAME}@${REPO_BRANCH}/${clean}`,
      headers: {},
    },
    {
      label: 'API do GitHub',
      url: `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${clean}?ref=${REPO_BRANCH}`,
      headers: {
        Accept: 'application/vnd.github.raw+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    },
  ];
}

function manifestMirrorUrls() {
  return mirrorUrls('update.json');
}

// Para o pacote: tenta primeiro o asarUrl do manifesto e depois os
// espelhos conhecidos de updates/app.asar.b64, sem repetir URL.
function packageMirrorUrls(asarUrl) {
  const mirrors = [];
  const seen = new Set();
  const push = (label, url, headers = {}) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    mirrors.push({ label, url, headers });
  };
  push('endereço do manifesto', String(asarUrl || '').trim());
  for (const m of mirrorUrls(UPDATE_PACKAGE_PATH)) push(m.label, m.url, m.headers);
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

// Payloads antigos quebrados (formato pré-correção) para limpeza:
// só arquivos app-*.asar dentro de userData/updates.
function isStalePayloadFileName(name) {
  return /^app-.+\.asar$/i.test(String(name || ''));
}

// Remove caminhos do usuário e URLs de um código de erro antes de ele
// aparecer na tela (print não pode vazar C:\Users\<nome>\...).
function sanitizeErrorCode(text) {
  return String(text || '')
    .replace(/[A-Za-z]:\\[^\s)'"]+/g, '<caminho>')
    .replace(/\/(?:home|Users|tmp|var|etc)\/[^\s)'"]+/g, '<caminho>')
    .replace(/https?:\/\/[^\s)'"]+/g, '<endereço>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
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
  // encoding: 'gzip' = pacote é gzip do asar em base64 (v0.3.3+);
  // ausente/'raw' = base64 do asar cru (formato antigo).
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
// Todos os caminhos chegam por variáveis de ambiente (LUME_UPDATE_*),
// sempre entre aspas no script, então espaços e caracteres especiais nos
// caminhos não quebram nada e nenhum caminho do usuário fica gravado no
// arquivo do script. Esta função é pura (só gera o texto) para ser
// testada sem Windows.
function buildApplyBatchScript() {
  return [
    '@echo off',
    'setlocal EnableExtensions',
    'set "LOG=%LUME_UPDATE_LOG%"',
    '>>"%LOG%" echo [%DATE% %TIME%] aplicador iniciado: de %LUME_UPDATE_FROM% para %LUME_UPDATE_TO% (pid antigo %LUME_UPDATE_PID%)',
    'echo iniciado>"%LUME_UPDATE_MARKER%"',
    'set /a WAITED=0',
    ':waitloop',
    'tasklist /FI "PID eq %LUME_UPDATE_PID%" /NH 2>nul | findstr /R /C:" %LUME_UPDATE_PID% " >nul',
    'if errorlevel 1 goto exited',
    'if %WAITED% GEQ 90 goto waittimeout',
    'ping -n 2 127.0.0.1 >nul',
    'set /a WAITED+=1',
    'goto waitloop',
    ':waittimeout',
    '>>"%LOG%" echo processo antigo nao encerrou em 90s; seguindo mesmo assim (a copia tem retentativas)',
    'goto copyphase',
    ':exited',
    '>>"%LOG%" echo processo antigo encerrado apos %WAITED%s',
    ':copyphase',
    'set "BACKUP=%LUME_UPDATE_TARGET%.bak"',
    'set /a TRY=0',
    'set "OK="',
    ':copyloop',
    'copy /Y "%LUME_UPDATE_TARGET%" "%BACKUP%" >nul 2>>"%LOG%"',
    'if errorlevel 1 goto copyfail',
    'copy /Y "%LUME_UPDATE_SOURCE%" "%LUME_UPDATE_TARGET%" >nul 2>>"%LOG%"',
    'if errorlevel 1 goto copyfail',
    'for %%A in ("%LUME_UPDATE_SOURCE%") do set "SRC_SIZE=%%~zA"',
    'for %%A in ("%LUME_UPDATE_TARGET%") do set "DST_SIZE=%%~zA"',
    'if not "%SRC_SIZE%"=="%DST_SIZE%" goto copyfail',
    'set "OK=1"',
    'goto donecopy',
    ':copyfail',
    'set /a TRY+=1',
    'if %TRY% GEQ 30 goto donecopy',
    'ping -n 2 127.0.0.1 >nul',
    'goto copyloop',
    ':donecopy',
    'if defined OK goto success',
    '>>"%LOG%" echo FALHA na troca apos %TRY% tentativas; restaurando o backup',
    'if exist "%BACKUP%" copy /Y "%BACKUP%" "%LUME_UPDATE_TARGET%" >nul 2>>"%LOG%"',
    '>"%LUME_UPDATE_RESULT%" echo {"status":"failed","from":"%LUME_UPDATE_FROM%","to":"%LUME_UPDATE_TO%","error":"copy-failed"}',
    'goto relaunch',
    ':success',
    '>>"%LOG%" echo troca concluida na tentativa %TRY% (tamanho %DST_SIZE% bytes)',
    '>"%LUME_UPDATE_RESULT%" echo {"status":"success","from":"%LUME_UPDATE_FROM%","to":"%LUME_UPDATE_TO%"}',
    ':relaunch',
    '>>"%LOG%" echo relancando o launcher',
    'start "" "%LUME_UPDATE_EXE%"',
    'if errorlevel 1 >>"%LOG%" echo AVISO: start retornou erro ao relancar',
    'endlocal',
    'exit /b 0',
    '',
  ].join('\r\n');
}

// Lê o update-result.json gravado pelo aplicador. Retorna null para
// qualquer coisa fora do formato (arquivo ausente, cortado, editado).
function parseUpdateResult(text) {
  let raw = null;
  try { raw = JSON.parse(String(text || '').trim()); } catch { return null; }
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
  if (result && result.status === 'success') {
    return compareVersions(currentVersion, result.to) >= 0
      ? `Última atualização aplicada com sucesso: você está na versão ${currentVersion}.`
      : `A atualização para a versão ${result.to} foi aplicada, mas o launcher abriu na ${currentVersion}. Verifique atualizações de novo.`;
  }
  if (result && result.status === 'failed') {
    return `A última atualização (para a versão ${result.to}) não foi aplicada e o launcher reabriu na versão ${currentVersion}. `
      + 'O motivo ficou registrado no log de atualização da pasta de dados; tente verificar atualizações de novo.';
  }
  if (pending && parseVersion(pending.to)
      && compareVersions(currentVersion, pending.to) < 0) {
    return `A última atualização (para a versão ${pending.to}) não foi concluída e o launcher continua na versão ${currentVersion}. `
      + 'Tente verificar atualizações de novo; se repetir, instale pelo instalador mais recente.';
  }
  if (pending && parseVersion(pending.to)
      && compareVersions(currentVersion, pending.to) >= 0) {
    return `Última atualização aplicada com sucesso: você está na versão ${currentVersion}.`;
  }
  return null;
}

module.exports = {
  UPDATE_MANIFEST_URL,
  UPDATE_PACKAGE_PATH,
  mirrorUrls,
  manifestMirrorUrls,
  packageMirrorUrls,
  payloadFileName,
  isStalePayloadFileName,
  sanitizeErrorCode,
  describeUpdateError,
  updateError,
  parseVersion,
  compareVersions,
  sha256Hex,
  verifySha256,
  validateManifest,
  evaluateManifest,
  buildApplyBatchScript,
  parseUpdateResult,
  startupUpdateMessage,
};
