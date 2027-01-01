// Métricas do overlay detalhado (v0.5.3): consumo do PC durante a
// sessão, SEM administrador e SEM injeção. Um PowerShell persistente
// (nasce/morre com a sessão, como o observador de F9) imprime uma
// linha JSON a cada ~2s; aqui ficam o script e o parse puro.
// Fontes locais: contadores de desempenho via CIM (CPU total/processo,
// GPU 3D, VRAM dedicada), Win32_OperatingSystem (RAM), registro da
// placa (VRAM total), zona térmica ACPI e nvidia-smi quando existe.
// O que a fonte não entrega vira null — nunca número inventado.
// Limites honestos sem admin: temperatura de CPU quase nunca vem
// (MSAcpi costuma exigir elevação) e GPU AMD/Intel pode não expor
// VRAM total/temperatura; nesses casos o campo fica null.
const { str, jsonParse, round, max, min, floor, fin, bool, num, txt, isObj, isStr, pick, values, keys } = require('./text');

const EMPTY_METRICS = { cpuPercent: null, cpuProcessPercent: null,
  gpuPercent: null, ramUsedGb: null, ramTotalGb: null,
  vramUsedGb: null, vramTotalGb: null, cpuTempC: null, gpuTempC: null };

const numOrNull = v => {
  if (v == null || v === '') return null;
  const n = num(txt(v).replace(',', '.'));
  return fin(n) ? n : null;
};
const pct = v => {
  const n = numOrNull(v);
  return n == null ? null : round(max(0, min(100, n)) * 10) / 10;
};
const gb = v => {
  const n = numOrNull(v);
  return n == null || n < 0 ? null : round(n * 100) / 100;
};
const temp = v => {
  const n = numOrNull(v);
  return n == null || n <= 0 || n > 130 ? null : round(n);
};
// nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,
// temperature.gpu --format=csv,noheader,nounits
// -> "45, 2048, 8192, 67" (memória em MiB). "[N/A]" vira null.
function parseNvidiaSmi(text) {
  const parts = str(text).split(',').map(s => s.trim());
  if (parts.length < 4) return null;
  const mib = v => {
    const n = numOrNull(v);
    return n == null ? null : gb(n / 1024);
  };
  const out = { gpuPercent: pct(parts[0]), vramUsedGb: mib(parts[1]),
    vramTotalGb: mib(parts[2]), gpuTempC: temp(parts[3]) };
  return values(out).some(v => v != null) ? out : null;
}
// Linha JSON do PowerShell (ou objeto) -> métricas do contrato
// overlayData.metrics. nvidia-smi, quando presente, vence os
// contadores genéricos de GPU/VRAM/temperatura (fonte do driver).
function parseMetrics(input) {
  let o = input;
  if (isStr(o)) {
    try { o = jsonParse(o.trim()); } catch { o = null; }
  }
  if (!isObj(o)) return { ...EMPTY_METRICS };
  const out = {
    ...pick(o, 'cpuPercent cpuProcessPercent gpuPercent', pct),
    ...pick(o, 'ramUsedGb ramTotalGb vramUsedGb vramTotalGb', gb),
    ...pick(o, 'cpuTempC gpuTempC', temp) };
  const nv = parseNvidiaSmi(o.nvidia);
  if (nv) {
    for (const k of keys(nv)) if (nv[k] != null) out[k] = nv[k];
  }
  // Coerência mínima: usado não passa do total conhecido.
  for (const [used, total] of [['ramUsedGb', 'ramTotalGb'],
    ['vramUsedGb', 'vramTotalGb']]) {
    if (out[used] != null && out[total] != null && out[used] > out[total]) {
      out[used] = out[total];
    }
  }
  return out;
}
// Coleta só com sessão ativa E overlay detalhado ligado.
const shouldCollectDetailed = (detailed, session) =>
  bool(detailed && session && !session.finishing);

// Script do coletor persistente. Cada fonte em try/catch próprio:
// uma classe ausente (ex.: contadores de GPU em Windows antigo) não
// derruba as outras. VRAM total e caminho do nvidia-smi são lidos
// uma vez, fora do laço, p/ não pesar. Sai sozinho se o launcher
// (parentPid) sumir.
function buildMetricsScript({ pid = 0, parentPid = 0, intervalMs = 2000 } = {}) {
  const gamePid = max(0, floor(num(pid) || 0));
  const parent = max(0, floor(num(parentPid) || 0));
  const wait = max(1000, floor(num(intervalMs) || 2000));
  // Aliases padrão do PowerShell (gcim/select/where/sort/measure/gp/
  // gcm/gps/sleep) e T = try/catch por fonte: script menor, mesmo
  // comportamento. Atribuições dentro de T são só em $o.<campo>.
  return [
    "$ErrorActionPreference='SilentlyContinue';function T($b){try{&$b}catch{}}",
    `$gamePid=${gamePid};$pp=${parent};$vt=$null;$nv=$null`,
    "try{$k='HardwareInformation.qwMemorySize';$v=gp 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -Name $k|sort $k -d|select -f 1;if($v){$vt=$v.$k/1GB}}catch{}",
    'try{$nv=(gcm nvidia-smi).Source}catch{}',
    'while(gps -Id $pp){',
    '$o=[ordered]@{cpuPercent=$null;cpuProcessPercent=$null;gpuPercent=$null;ramUsedGb=$null;ramTotalGb=$null;vramUsedGb=$null;vramTotalGb=$vt;cpuTempC=$null;gpuTempC=$null;nvidia=$null}',
    'T{$c=gcim Win32_PerfFormattedData_PerfOS_Processor -Filter "Name=\'_Total\'";if($c){$o.cpuPercent=[double]$c.PercentProcessorTime}}',
    'if($gamePid -gt 0){T{$p=gcim Win32_PerfFormattedData_PerfProc_Process -Filter "IDProcess=$gamePid"|select -f 1;if($p){$o.cpuProcessPercent=[double]$p.PercentProcessorTime/[Environment]::ProcessorCount}}}',
    'T{$os=gcim Win32_OperatingSystem;if($os){$o.ramTotalGb=$os.TotalVisibleMemorySize/1048576;$o.ramUsedGb=($os.TotalVisibleMemorySize-$os.FreePhysicalMemory)/1048576}}',
    "T{$e=gcim Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine|where Name -match 'engtype_3D';if($e){$o.gpuPercent=($e|measure UtilizationPercentage -Sum).Sum}}",
    'T{$m=gcim Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory|sort DedicatedUsage -d|select -f 1;if($m){$o.vramUsedGb=$m.DedicatedUsage/1GB}}',
    'T{$t=gcim MSAcpi_ThermalZoneTemperature -Namespace root/wmi|select -f 1;if($t){$o.cpuTempC=$t.CurrentTemperature/10-273.15}}',
    'if($nv){T{$o.nvidia=(& $nv --query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits|select -f 1)}}',
    '[pscustomobject]$o|ConvertTo-Json -Compress',
    `sleep -m ${wait}}`,
  ].join(';');
}
const buildMetricsCommand = opts => ({ file: 'powershell.exe',
  args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-Command', buildMetricsScript(opts)] });

module.exports = { EMPTY_METRICS, parseMetrics, parseNvidiaSmi,
  shouldCollectDetailed, buildMetricsScript, buildMetricsCommand };
