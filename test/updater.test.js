const test = require('node:test');
const assert = require('node:assert');
const {
  compareVersions, sha256Hex, verifySha256, validateManifest, evaluateManifest,
  manifestMirrorUrls, packageMirrorUrls, describeUpdateError, updateError,
  payloadFileName, sanitizeErrorCode,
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

test('espelhos do pacote: canônico main/updates primeiro, manifesto por último', () => {
  const known = packageMirrorUrls(
    'https://raw.githubusercontent.com/Erikkkkjk/Lume-Launcher/main/updates/app.asar.b64');
  assert.deepEqual(known.map(m => m.url), [
    'https://raw.githubusercontent.com/Erikkkkjk/Lume-Launcher/main/updates/app.asar.b64',
    'https://cdn.jsdelivr.net/gh/Erikkkkjk/Lume-Launcher@main/updates/app.asar.b64',
    'https://api.github.com/repos/Erikkkkjk/Lume-Launcher/contents/updates/app.asar.b64?ref=main',
  ]);
  // Manifesto apontando p/ outro lugar (commit fixado): o caminho
  // canônico continua na lista, na frente; o endereço dele vai atrás.
  const pinned = packageMirrorUrls(
    'https://raw.githubusercontent.com/Erikkkkjk/Lume-Launcher/abc123/updates/app.asar.b64');
  assert.equal(pinned.length, 4);
  assert.match(pinned[0].url, /\/main\/updates\/app\.asar\.b64$/);
  assert.match(pinned[3].url, /\/abc123\/updates\/app\.asar\.b64$/);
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
  assert.match(script, /echo iniciado>"%LU_MARKER%"/);
  // Espera o processo antigo pelo PID, com timeout.
  assert.match(script, /tasklist \/FI "PID eq %LU_PID%"/);
  assert.match(script, /W% GEQ 90/);
  // Backup, troca e conferência de tamanho.
  assert.match(script, /copy \/Y "%LU_TARGET%" "%B%"/);
  assert.match(script, /copy \/Y "%LU_SOURCE%" "%LU_TARGET%"/);
  assert.match(script, /SS%"=="%DS%/);
  // Falha restaura o backup e grava resultado; sucesso grava resultado.
  assert.match(script, /"status":"failed"/);
  assert.match(script, /"status":"success"/);
  assert.match(script, /restaurando o backup/);
  // Relançamento é o destino comum de sucesso E falha (goto relaunch
  // depois do bloco de falha; sucesso cai direto no rótulo).
  assert.match(script, /goto relaunch/);
  assert.match(script, /:relaunch\r\n>>"%LOG%" echo relancando/);
  assert.match(script, /start "" "%LU_EXE%"/);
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

// ---------- v0.5.2: manifesto/payload dessincronizados ----------
const zlib = require('zlib');
const { collectManifests, tryMirrors, decodePackage } =
  require('../src/lib/updater');

const b64gzip = buf => zlib.gzipSync(buf).toString('base64');
const manifestJson = (version, sha256, extra = {}) => JSON.stringify({
  version, notes: '', sha256, encoding: 'gzip', minVersion: '0.4.1',
  asarUrl: 'https://raw.githubusercontent.com/Erikkkkjk/Lume-Launcher/commitvelho/updates/app.asar.b64',
  ...extra,
});

test('validateManifest: encoding desconhecido e credencial na URL rejeitam', () => {
  const hash = sha256Hex(Buffer.from('x'));
  const base = { version: '0.5.2', sha256: hash,
    asarUrl: 'https://exemplo.com/app.asar.b64' };
  assert.equal(validateManifest({ ...base, encoding: 'gzip' }).encoding, 'gzip');
  assert.equal(validateManifest(base).encoding, 'raw');
  assert.throws(() => validateManifest({ ...base, encoding: 'brotli' }),
    /encoding/);
  assert.throws(() => validateManifest({ ...base, sha256: 'abc' }), /sha256/);
  assert.throws(() => validateManifest({
    ...base, asarUrl: 'https://user:pass@exemplo.com/app.asar.b64' }), /https/);
  assert.equal(validateManifest({ ...base, version: 'v0.5.2' }).version, '0.5.2');
});

test('simulação: manifesto 0.5.1 quebrado num espelho, acha 0.5.2 íntegro', async () => {
  const asar = Buffer.from('asar novo da 0.5.2');
  const good = manifestJson('0.5.2', sha256Hex(asar));
  // 0.5.1 dessincronizado: sha que não bate com pacote nenhum e
  // encoding que o atualizador não conhece.
  const broken = manifestJson('0.5.1', 'f'.repeat(64), { encoding: 'zip' });
  const byUrl = new Map();
  const mirrors = manifestMirrorUrls();
  byUrl.set(mirrors[0].url, broken); // raw em cache com o quebrado
  byUrl.set(mirrors[1].url, good); // jsDelivr já com o novo
  // API fora do ar.
  const fetchText = async url => {
    if (!byUrl.has(url)) throw updateError('HTTP 503');
    return byUrl.get(url);
  };
  const { manifest, failures } = await collectManifests(mirrors, fetchText);
  assert.equal(manifest.version, '0.5.2');
  assert.equal(evaluateManifest('0.5.1', manifest), 'update');
  assert.equal(failures.length, 2);
  // Pacote: canônico raw serve pacote velho (hash diverge, descarta),
  // jsDelivr serve o íntegro.
  const pkgMirrors = packageMirrorUrls(manifest.asarUrl);
  const pkgByUrl = new Map([
    [pkgMirrors[0].url, b64gzip(Buffer.from('asar velho'))],
    [pkgMirrors[1].url, b64gzip(asar)],
  ]);
  const got = await tryMirrors(pkgMirrors,
    async url => {
      if (!pkgByUrl.has(url)) throw updateError('HTTP 404');
      return pkgByUrl.get(url);
    },
    text => decodePackage(text, manifest));
  assert.deepEqual(got, asar);
});

test('simulação: hash errado em todos os espelhos descarta e erra por espelho', async () => {
  const manifest = validateManifest(JSON.parse(
    manifestJson('0.5.2', sha256Hex(Buffer.from('esperado')))));
  const mirrors = packageMirrorUrls(manifest.asarUrl);
  await assert.rejects(
    tryMirrors(mirrors,
      async () => b64gzip(Buffer.from('outra coisa')),
      text => decodePackage(text, manifest)),
    err => {
      assert.equal(err.failures.length, mirrors.length);
      assert.ok(err.failures.every(f => f.code === 'hash não confere'));
      // Código final curto, sem URL/caminho vazado.
      const code = describeUpdateError(err);
      assert.match(code, /GitHub raw: hash não confere/);
      assert.ok(!/https?:|commitvelho|C:\\/.test(code));
      return true;
    });
  // gzip ilegível também é pacote inválido, não exceção crua.
  assert.throws(() => decodePackage('!!!não-é-base64-gzip!!!', manifest),
    /pacote/);
});

test('simulação: minVersion respeitado e manifesto velho válido não esconde o novo', async () => {
  const asar = Buffer.from('asar');
  const mirrors = manifestMirrorUrls();
  const texts = new Map([
    [mirrors[0].url, manifestJson('0.5.1', 'a'.repeat(64))], // válido, velho
    [mirrors[1].url, manifestJson('0.5.2', sha256Hex(asar),
      { minVersion: '0.5.0' })],
  ]);
  const { manifest } = await collectManifests(mirrors,
    async url => texts.get(url));
  assert.equal(manifest.version, '0.5.2');
  assert.equal(evaluateManifest('0.4.9', manifest), 'needs-full');
  assert.equal(evaluateManifest('0.5.0', manifest), 'update');
  assert.equal(evaluateManifest('0.5.2', manifest), 'none');
});
