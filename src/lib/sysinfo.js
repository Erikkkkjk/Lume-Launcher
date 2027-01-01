// PC x requisitos (v0.5.2): compara o mínimo do jogo com o PC sem
// prometer desempenho. RAM/espaço são número contra número; CPU/GPU
// usam tier aproximado de modelos comuns — modelo fora da tabela é
// 'unknown', nunca chute. Quem roda o PowerShell é o main; aqui só a
// string do comando e a lógica pura (testável sem Windows).

// JSON único {cpu,gpu,ramGB,freeGB,os} via CIM. GPU: ignora adaptador
// básico/virtual e prefere a de maior AdapterRAM (campo de 32 bits,
// satura acima de 4 GB — desempate imperfeito em PC com 2 GPUs fortes).
// freeGB é o disco do sistema (o jogo pode instalar em outro disco).
const { str, lower, strTrim, jsonParse, round, max, min, floor, bool, fin } = require('./text');
const POWERSHELL_PC_INFO =
  "$c=(gcim Win32_Processor|select -f 1).Name;"
  + "$g=gcim Win32_VideoController|where{$_.Name -notmatch 'Basic|Remote|Virtual'}|sort AdapterRAM -d|select -f 1;"
  + 'if(-not $g){$g=gcim Win32_VideoController|select -f 1};'
  + '$o=gcim Win32_OperatingSystem;'
  + '$d=gcim Win32_LogicalDisk -Filter "DeviceID=\'$env:SystemDrive\'";'
  + '[pscustomobject]@{cpu=$c;gpu=$g.Name;'
  + 'ramGB=[math]::Round($o.TotalVisibleMemorySize/1MB,1);'
  + 'freeGB=[math]::Round($d.FreeSpace/1GB,1);os=$o.Caption}'
  + '|ConvertTo-Json -Compress';

const num = v => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return fin(n) && n > 0 ? round(n * 10) / 10 : null;
};
// Aceita o objeto do PowerShell ou o JSON cru (stdout). Campo ausente
// vira ''/null — comparação depois trata como sem dados.
function parsePcInfo(input) {
  let o = input;
  if (typeof o === 'string') { try { o = jsonParse(o); } catch { o = null; } }
  if (!o || typeof o !== 'object') {
    return { cpu: '', gpu: '', ramGB: null, freeGB: null, os: '' };
  }
  const gpu = Array.isArray(o.gpu) ? o.gpu.find(Boolean) : o.gpu;
  return { cpu: strTrim(o.cpu), gpu: strTrim(gpu),
    ramGB: num(o.ramGB), freeGB: num(o.freeGB), os: strTrim(o.os) };
}

// ---- tiers aproximados (só p/ comparar mínimo x PC) ----
const clamp = (n, lo, hi) => max(lo, min(hi, n));
// Uma GPU citada no texto -> tier, ou null se fora da tabela.
function gpuTierOne(text) {
  const s = ` ${lower(text)} `;
  let m = s.match(/\brtx\s*([2-5])0([5-9])0\b/); // RTX 2060..5090
  if (m) return clamp({ 2: 5, 3: 6, 4: 8, 5: 10 }[m[1]] + Number(m[2]) - 6, 3, 14);
  m = s.match(/\bgtx\s*(16|10|9|7)([5-9])0\b/); // GTX 750..1660
  if (m) return clamp({ 16: 4, 10: 3, 9: 2, 7: 1 }[m[1]] + (Number(m[2]) - 6), 0, 6);
  m = s.match(/\brx\s*([5-9])([5-9])00\b/); // RX 5500..7900/9070(aprox)
  if (m) return clamp(Number(m[1]) + Number(m[2]) - 7, 2, 12);
  m = s.match(/\brx\s*(4|5)([5-9])0\b/); // RX 460..590
  if (m) return clamp(Number(m[2]) - 5, 0, 4);
  m = s.match(/\bvega\s*(56|64)\b/);
  if (m) return m[1] === '64' ? 5 : 4;
  m = s.match(/\barc\s*a([357])\d0\b/); // Intel Arc A380/A580/A750
  if (m) return floor(2 + Number(m[1]) / 2);
  if (/\b(iris\s*xe|uhd\s*graphics|hd\s*graphics|vega\s*[38]\b|radeon\s*graphics)\b/.test(s)) return 1;
  return null;
}
function cpuTierOne(text) {
  const s = ` ${lower(text)} `;
  let m = s.match(/\bi([3579])\s*-?\s*(\d{4,5})/); // Core i5-12400, i7 9700K
  if (m) {
    const gen = Number(m[2].slice(0, m[2].length - 3));
    return clamp({ 3: 2, 5: 4, 7: 6, 9: 8 }[m[1]]
      + clamp(round((gen - 9) / 3), -2, 2), 0, 11);
  }
  m = s.match(/\bryzen\s*([3579])\s*-?\s*(\d{4,5})/); // Ryzen 5 5600
  if (m) {
    const series = Number(m[2][0]);
    return clamp({ 3: 2, 5: 4, 7: 6, 9: 8 }[m[1]]
      + clamp(round((series - 3) / 2), -1, 3), 0, 11);
  }
  if (/\b(pentium|celeron|athlon)\b/.test(s)) return 1;
  if (/\bfx[-\s]?\d{4}\b/.test(s)) return 2;
  return null;
}
// Requisito cita alternativas ("GTX 1060 / RX 580"): vale a mais leve.
const minTier = (text, fn) => {
  const tiers = str(text).split(/\s*(?:\/|\bou\b|\bor\b|,|;)\s*/i)
    .map(fn).filter(t => t != null);
  return tiers.length ? min(...tiers) : null;
};

const gb = n => `${String(n).replace('.', ',')} GB`;
// req: minimum de details.js (ou requirements inteiro). pc: parsePcInfo.
// verdict: 'roda' tudo conhecido ok | 'talvez' falta dado ou tier 1
// abaixo | 'nao-roda' falta clara | 'sem-dados' nada comparável.
function evaluateRequirements(req, pc) {
  const r = (req && req.minimum) ? req.minimum : (req || {});
  const p = parsePcInfo(pc);
  const checks = [];
  const add = (label, need, have, status, hard) =>
    checks.push({ label, need, have, status, hard: bool(hard) });
  // RAM com folga de 0,5 GB (16 GB instalado lê 15,9 utilizável).
  add('Memória RAM', r.ramGB ? gb(r.ramGB) : '—', p.ramGB ? gb(p.ramGB) : '—',
    !r.ramGB || !p.ramGB ? 'unknown' : p.ramGB >= r.ramGB - 0.5 ? 'ok' : 'fail', true);
  add('Espaço livre', r.storageGB ? gb(r.storageGB) : '—',
    p.freeGB != null ? gb(p.freeGB) : '—',
!r.storageGB || p.freeGB == null ? 'unknown'
      : p.freeGB >= r.storageGB ? 'ok' : 'fail', true);
  const tierCheck = (label, needText, haveText, fn) => {
    const need = minTier(needText, fn), have = fn(haveText);
    add(label, String(needText || '—'), String(haveText || '—'),
need == null || have == null ? 'unknown'
        : have >= need ? 'ok' : 'fail',
      need != null && have != null && have <= need - 2);
  };
  tierCheck('Processador', r.cpu, p.cpu, cpuTierOne);
  tierCheck('Placa de vídeo', r.gpu, p.gpu, gpuTierOne);
  const known = checks.filter(c => c.status !== 'unknown');
  let verdict = 'sem-dados';
  if (known.length) {
    if (checks.some(c => c.status === 'fail' && c.hard)) verdict = 'nao-roda';
    else if (checks.some(c => c.status !== 'ok')) verdict = 'talvez';
    else verdict = 'roda';
  }
  for (const c of checks) delete c.hard;
  return { verdict, checks };
}

module.exports = { POWERSHELL_PC_INFO, parsePcInfo, evaluateRequirements };
