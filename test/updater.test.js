const test = require('node:test');
const assert = require('node:assert');
const {
  compareVersions, sha256Hex, verifySha256, validateManifest, evaluateManifest,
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
