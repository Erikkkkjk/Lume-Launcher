const test = require('node:test');
const assert = require('node:assert');
const {
  compareVersions, sha256Hex, verifySha256, validateManifest, evaluateManifest,
  manifestMirrorUrls, packageMirrorUrls, describeUpdateError, updateError,
  payloadFileName, isStalePayloadFileName, sanitizeErrorCode,
} = require('../src/lib/updater');

test('compareVersions: maior, menor, igual e prefixo v', () => {
  assert.equal(compareVersions('0.3.0', '0.2.0'), 1);
  assert.equal(compareVersions('0.2.0', '0.3.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('v0.10.0', '0.9.9'), 1); // numérico, não texto
  assert.equal(compareVersions('lixo', '0.0.1'), -1);
});

test('verifySha256: aceita o hash certo e rejeita o errado', () => {
  const buf = Buffer.from('conteúdo de teste do asar');
  const hash = sha256Hex(buf);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(verifySha256(buf, hash), true);
  assert.equal(verifySha256(buf, hash.toUpperCase()), true);
  assert.equal(verifySha256(Buffer.from('outro conteúdo'), hash), false);
  assert.equal(verifySha256(buf, 'não-é-hash'), false);
  assert.equal(verifySha256(buf, ''), false);
});

test('validateManifest: normaliza e rejeita manifesto quebrado', () => {
  const hash = sha256Hex(Buffer.from('x'));
  const m = validateManifest({
    version: '0.3.0', notes: 'Novidades', sha256: hash.toUpperCase(),
    asarUrl: 'https://raw.githubusercontent.com/Erikkkkjk/Lume-Launcher/main/updates/app.asar.b64',
  });
  assert.equal(m.version, '0.3.0');
  assert.equal(m.sha256, hash);
  assert.equal(m.minVersion, null);
  assert.throws(() => validateManifest({ version: '0.3.0' }));
  assert.throws(() => validateManifest({
    version: '0.3.0', sha256: hash, asarUrl: 'http://exemplo.com/app.asar.b64',
  }));
  assert.throws(() => validateManifest({
    version: 'banana', sha256: hash, asarUrl: 'https://exemplo.com/app.asar.b64',
  }));
});

test('evaluateManifest: none, update e needs-full', () => {
  const base = { version: '0.3.0', notes: '', asarUrl: 'https://x/y', sha256: 'a'.repeat(64), minVersion: null };
  assert.equal(evaluateManifest('0.3.0', base), 'none');
  assert.equal(evaluateManifest('0.4.0', base), 'none');
  assert.equal(evaluateManifest('0.2.0', base), 'update');
  assert.equal(evaluateManifest('0.2.0', { ...base, minVersion: '0.2.0' }), 'update');
  assert.equal(evaluateManifest('0.1.0', { ...base, minVersion: '0.2.0' }), 'needs-full');
});

test('espelhos do manifesto: raw, jsDelivr e API do GitHub, nessa ordem', () => {
  const mirrors = manifestMirrorUrls();
  assert.deepEqual(mirrors.map(m => m.url), [
    'https://raw.githubusercontent.com/Erikkkkjk/Lume-Launcher/main/update.json',
    'https://cdn.jsdelivr.net/gh/Erikkkkjk/Lume-Launcher@main/update.json',
    'https://api.github.com/repos/Erikkkkjk/Lume-Launcher/contents/update.json?ref=main',
  ]);
  assert.equal(mirrors[2].headers.Accept, 'application/vnd.github.raw+json');
});

test('espelhos do pacote: asarUrl primeiro, depois os conhecidos, sem repetir', () => {
  const known = packageMirrorUrls(
    'https://raw.githubusercontent.com/Erikkkkjk/Lume-Launcher/main/updates/app.asar.b64');
  assert.deepEqual(known.map(m => m.url), [
    'https://raw.githubusercontent.com/Erikkkkjk/Lume-Launcher/main/updates/app.asar.b64',
    'https://cdn.jsdelivr.net/gh/Erikkkkjk/Lume-Launcher@main/updates/app.asar.b64',
    'https://api.github.com/repos/Erikkkkjk/Lume-Launcher/contents/updates/app.asar.b64?ref=main',
  ]);
  const custom = packageMirrorUrls('https://exemplo.com/pacote.b64');
  assert.equal(custom[0].url, 'https://exemplo.com/pacote.b64');
  assert.equal(custom.length, 4);
  assert.equal(packageMirrorUrls('').length, 3);
});

test('describeUpdateError: código curto para o print do usuário', () => {
  assert.equal(describeUpdateError(updateError('hash não confere')), 'hash não confere');
  assert.equal(describeUpdateError(new Error('HTTP 404 em https://x')), 'HTTP 404');
  const timeout = new Error('The operation was aborted due to timeout');
  timeout.name = 'TimeoutError';
  assert.equal(describeUpdateError(timeout), 'tempo esgotado');
  const netErr = new TypeError('fetch failed');
  netErr.cause = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
  assert.equal(describeUpdateError(netErr), 'ETIMEDOUT');
  assert.equal(describeUpdateError(new TypeError('fetch failed')), 'rede (fetch failed)');
  assert.equal(describeUpdateError(new Error('manifesto sem versão válida')), 'manifesto inválido');
});

test('payloadFileName: nunca termina em .asar (bug Invalid package)', () => {
  // O Electron intercepta fs em caminhos .asar; o payload baixado em
  // userData/updates precisa de extensão neutra.
  for (const v of ['0.4.1', '1.0.0', 'v2.3.4', '', null, undefined, '0.4.1.asar']) {
    const name = payloadFileName(v);
    assert.ok(!/\.asar$/i.test(name), `${name} não pode terminar em .asar`);
    assert.ok(name.endsWith('.bin'), `${name} deve terminar em .bin`);
  }
  assert.equal(payloadFileName('0.4.1'), 'app-0.4.1.bin');
});

test('isStalePayloadFileName: só payloads antigos app-*.asar', () => {
  assert.equal(isStalePayloadFileName('app-0.3.3.asar'), true);
  assert.equal(isStalePayloadFileName('app-0.4.0.ASAR'), true);
  assert.equal(isStalePayloadFileName('app-0.4.1.bin'), false);
  assert.equal(isStalePayloadFileName('apply-update.ps1'), false);
  assert.equal(isStalePayloadFileName('lume-launcher-data.json'), false);
  assert.equal(isStalePayloadFileName(''), false);
});

test('describeUpdateError: não vaza caminho do usuário', () => {
  const err = new Error('Invalid package C:\\Users\\Erikz\\AppData\\Roaming\\Lume Launcher\\updates\\app-0.3.3.asar');
  assert.equal(describeUpdateError(err), 'pacote inválido');
  const coded = updateError('falha em C:\\Users\\Erikz\\AppData\\Roaming\\Lume Launcher\\x.bin');
  assert.ok(!describeUpdateError(coded).includes('Erikz'));
  assert.ok(!sanitizeErrorCode('/home/erik/updates/app.bin quebrou').includes('/home/erik'));
});

const { buildApplyBatchScript, parseUpdateResult, startupUpdateMessage } =
  require('../src/lib/updater');

test('buildApplyBatchScript: relança em todos os caminhos, com log e resultado', () => {
  const script = buildApplyBatchScript();
  // Marcador de início: o app só fecha depois de ver isso.
  assert.match(script, /echo iniciado>"%LUME_UPDATE_MARKER%"/);
  // Espera o processo antigo pelo PID, com timeout.
  assert.match(script, /tasklist \/FI "PID eq %LUME_UPDATE_PID%"/);
  assert.match(script, /WAITED% GEQ 90/);
  // Backup, troca e conferência de tamanho.
  assert.match(script, /copy \/Y "%LUME_UPDATE_TARGET%" "%BACKUP%"/);
  assert.match(script, /copy \/Y "%LUME_UPDATE_SOURCE%" "%LUME_UPDATE_TARGET%"/);
  assert.match(script, /SRC_SIZE%"=="%DST_SIZE%/);
  // Falha restaura o backup e grava resultado; sucesso grava resultado.
  assert.match(script, /"status":"failed"/);
  assert.match(script, /"status":"success"/);
  assert.match(script, /restaurando o backup/);
  // Relançamento é o destino comum de sucesso E falha (goto relaunch
  // depois do bloco de falha; sucesso cai direto no rótulo).
  assert.match(script, /goto relaunch/);
  assert.match(script, /:relaunch\r\n>>"%LOG%" echo relancando/);
  assert.match(script, /start "" "%LUME_UPDATE_EXE%"/);
  // Nenhum caminho do usuário embutido: tudo por variável de ambiente.
  assert.ok(!/[A-Za-z]:\\/.test(script), 'script não pode conter caminho absoluto');
  assert.ok(!/powershell/i.test(script), 'sem PowerShell no aplicador');
  // CRLF: arquivo .cmd no Windows.
  assert.ok(script.includes('\r\n'));
});

test('parseUpdateResult: aceita o formato do aplicador e rejeita lixo', () => {
  assert.deepEqual(
    parseUpdateResult('{"status":"success","from":"0.4.2","to":"0.4.3"}\r\n'),
    { status: 'success', from: '0.4.2', to: '0.4.3', error: '' });
  assert.equal(
    parseUpdateResult('{"status":"failed","from":"0.4.2","to":"0.4.3","error":"copy-failed"}').error,
    'copy-failed');
  assert.equal(parseUpdateResult(''), null);
  assert.equal(parseUpdateResult('não é json'), null);
  assert.equal(parseUpdateResult('{"status":"talvez","to":"0.4.3"}'), null);
  assert.equal(parseUpdateResult('{"status":"success","to":"banana"}'), null);
});

test('startupUpdateMessage: sucesso, falha e aplicador que não concluiu', () => {
  const ok = { status: 'success', from: '0.4.2', to: '0.4.3', error: '' };
  assert.match(startupUpdateMessage(ok, null, '0.4.3'), /sucesso.*0\.4\.3/);
  const failed = { status: 'failed', from: '0.4.2', to: '0.4.3', error: 'copy-failed' };
  assert.match(startupUpdateMessage(failed, null, '0.4.2'), /não foi aplicada.*0\.4\.2/);
  // Sem resultado, mas com pendência e versão antiga: avisa, sem silêncio.
  assert.match(
    startupUpdateMessage(null, { from: '0.4.2', to: '0.4.3' }, '0.4.2'),
    /não foi concluída.*0\.4\.2/);
  // Pendência com versão já nova conta como sucesso.
  assert.match(
    startupUpdateMessage(null, { from: '0.4.2', to: '0.4.3' }, '0.4.3'), /sucesso/);
  assert.equal(startupUpdateMessage(null, null, '0.4.3'), null);
});
