const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { POWERSHELL_PC_INFO, parsePcInfo, evaluateRequirements } =
  require('../src/lib/sysinfo');
const fx = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
const cases = fx('sysinfo-cases.json');
const byLabel = r => Object.fromEntries(r.checks.map(c => [c.label, c]));

test('parsePcInfo: objeto, JSON cru e lixo', () => {
  assert.deepEqual(parsePcInfo(cases.pcBom), cases.pcBom);
  assert.deepEqual(parsePcInfo(JSON.stringify(cases.pcBom)), cases.pcBom);
  assert.deepEqual(parsePcInfo('não é json'),
    { cpu: '', gpu: '', ramGB: null, freeGB: null, os: '' });
  assert.equal(parsePcInfo({ ramGB: '16,0', gpu: ['RTX 3060', 'UHD'] }).ramGB, 16);
  assert.equal(parsePcInfo({ gpu: ['RTX 3060', 'UHD'] }).gpu, 'RTX 3060');
});
test('POWERSHELL_PC_INFO: um comando CIM que devolve JSON', () => {
  for (const cls of ['Win32_Processor', 'Win32_VideoController',
    'Win32_OperatingSystem', 'Win32_LogicalDisk']) {
    assert.match(POWERSHELL_PC_INFO, new RegExp(cls));
  }
  assert.match(POWERSHELL_PC_INFO, /ConvertTo-Json/);
  assert.doesNotMatch(POWERSHELL_PC_INFO, /\n/);
});
test('evaluateRequirements: PC bom roda (RAM 15,9 conta como 16)', () => {
  const r = evaluateRequirements(cases.reqMedio, cases.pcBom);
  assert.equal(r.verdict, 'roda');
  assert.ok(r.checks.every(c => c.status === 'ok'));
  assert.equal(byLabel(r)['Memória RAM'].need, '8 GB');
  // Aceita requirements inteiro (usa o mínimo).
  assert.equal(evaluateRequirements({ minimum: cases.reqMedio }, cases.pcBom).verdict, 'roda');
});
test('evaluateRequirements: PC fraco não roda, com fail por item', () => {
  const r = evaluateRequirements(cases.reqMedio, cases.pcFraco);
  assert.equal(r.verdict, 'nao-roda');
  assert.equal(byLabel(r)['Memória RAM'].status, 'fail');
  assert.equal(byLabel(r)['Espaço livre'].status, 'fail');
  assert.equal(byLabel(r)['Placa de vídeo'].status, 'fail');
});
test('evaluateRequirements: modelo desconhecido = unknown/talvez, sem chute', () => {
  const r = evaluateRequirements(cases.reqMedio, cases.pcDesconhecido);
  assert.equal(r.verdict, 'talvez');
  assert.equal(byLabel(r).Processador.status, 'unknown');
  assert.equal(byLabel(r)['Placa de vídeo'].status, 'unknown');
  assert.equal(byLabel(r)['Memória RAM'].status, 'ok');
});
test('evaluateRequirements: sem requisitos ou sem PC = sem-dados', () => {
  assert.equal(evaluateRequirements(cases.reqVazio, cases.pcBom).verdict, 'sem-dados');
  assert.equal(evaluateRequirements(null, null).verdict, 'sem-dados');
  assert.equal(evaluateRequirements(cases.reqMedio, {}).verdict, 'sem-dados');
});
test('evaluateRequirements: GPU um tier abaixo é talvez, não nao-roda', () => {
  const pc = { ...cases.pcBom, gpu: 'NVIDIA GeForce GTX 1050' };
  const r = evaluateRequirements(cases.reqMedio, pc);
  assert.equal(byLabel(r)['Placa de vídeo'].status, 'fail');
  assert.equal(r.verdict, 'talvez');
});
