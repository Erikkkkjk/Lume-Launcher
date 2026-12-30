// Parser/estatísticas de CSV do PresentMon (console). Nunca inventa dados:
// sem linhas válidas, retorna null e a UI mostra "medição indisponível".
function splitCsvLine(line) {
  const out = []; let cur = ''; let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i+1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur); return out.map(s => s.trim());
}
const FRAME_COLS = ['MsBetweenPresents', 'MsBetweenAppStart', 'FrameTime', 'DisplayedTime', 'MsBetweenDisplayChange'];
function parsePresentMonCsv(text) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return { frames: [], columns: [] };
  const header = splitCsvLine(lines[0]);
  const idx = name => header.findIndex(h => h.toLowerCase() === name.toLowerCase());
  let frameIdx = -1;
  for (const c of FRAME_COLS) { frameIdx = idx(c); if (frameIdx >= 0) break; }
  if (frameIdx < 0) return { frames: [], columns: header };
  const cpuIdx = ['MsCPUBusy', 'CPUBusy'].map(idx).find(i => i >= 0) ?? -1;
  const gpuIdx = ['MsGPUBusy', 'GPUBusy'].map(idx).find(i => i >= 0) ?? -1;
  const droppedIdx = idx('Dropped');
  const frames = [];
  for (const line of lines.slice(1)) {
    const cols = splitCsvLine(line);
    const ms = Number(cols[frameIdx]);
    if (!Number.isFinite(ms) || ms <= 0 || ms > 1000) continue;
    if (droppedIdx >= 0 && cols[droppedIdx] === '1') continue;
    frames.push({
      ms,
      cpuBusyMs: cpuIdx >= 0 ? Number(cols[cpuIdx]) || null : null,
      gpuBusyMs: gpuIdx >= 0 ? Number(cols[gpuIdx]) || null : null,
    });
  }
  return { frames, columns: header };
}
function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p / 100 * sorted.length) - 1));
  return sorted[i];
}
function summarizeFrames(frames) {
  const clean = (frames || []).filter(f => Number.isFinite(f.ms) && f.ms > 0);
  if (clean.length < 30) return null; // amostra curta demais para resumo honesto
  const times = clean.map(f => f.ms);
  const sorted = [...times].sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const worstCount = Math.max(1, Math.floor(times.length * 0.01));
  const worstMean = sorted.slice(-worstCount).reduce((a, b) => a + b, 0) / worstCount;
  const median = percentile(sorted, 50);
  const stutters = times.filter(ms => ms > median * 2 && ms > 25).length;
  const avg = key => {
    const vals = clean.map(f => f[key]).filter(v => Number.isFinite(v));
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  const cpuBusy = avg('cpuBusyMs'); const gpuBusy = avg('gpuBusyMs');
  return {
    frameCount: clean.length,
    durationSeconds: Math.round(times.reduce((a, b) => a + b, 0) / 1000),
    avgFps: Math.round(1000 / mean),
    onePercentLowFps: Math.round(1000 / worstMean),
    minFpsApprox: Math.round(1000 / percentile(sorted, 99.9)),
    avgFrameMs: Math.round(mean * 10) / 10,
    p95FrameMs: Math.round(percentile(sorted, 95) * 10) / 10,
    stutterCount: stutters,
    cpuBusyRatio: cpuBusy != null ? Math.round(cpuBusy / mean * 100) / 100 : null,
    gpuBusyRatio: gpuBusy != null ? Math.round(gpuBusy / mean * 100) / 100 : null,
  };
}
function performanceTips(s) {
  if (!s) return ['Medição indisponível nesta sessão. Abra o jogo pelo launcher, jogue alguns minutos e feche o jogo para gerar o resumo.'];
  const tips = [];
  const lowRatio = s.onePercentLowFps / Math.max(1, s.avgFps);
  if (s.avgFps >= 60 && lowRatio >= 0.75 && s.stutterCount <= Math.max(3, s.frameCount * 0.002)) {
    tips.push('Desempenho já está bom e estável. Não precisa mexer nas configurações.');
  }
  if (s.gpuBusyRatio != null && s.gpuBusyRatio >= 0.92) {
    tips.push('A GPU ficou ocupada quase o tempo todo (limitando o FPS): tente baixar resolução/escala de renderização, sombras, reflexos ou ligar DLSS/FSR/XeSS em modo Qualidade.');
  }
  if (s.cpuBusyRatio != null && s.cpuBusyRatio >= 0.92 && (s.gpuBusyRatio == null || s.gpuBusyRatio < 0.85)) {
    tips.push('Sinais de limite de CPU: feche apps em segundo plano, reduza distância de visão/população/NPCs e verifique se o plano de energia está em Alto desempenho.');
  }
  if (lowRatio < 0.6) {
    tips.push('O 1% low está bem abaixo da média (travadinhas): reduza texturas se a VRAM estiver no limite, instale o jogo em SSD e feche gravações/overlays extras.');
  }
  if (s.stutterCount > Math.max(10, s.frameCount * 0.005)) {
    tips.push('Foram detectados muitos quadros bem mais lentos que o normal. Atualize o driver de vídeo e teste limitar o FPS um pouco abaixo da média para estabilizar o tempo de quadro.');
  }
  if (s.avgFps < 30) {
    tips.push('Média abaixo de 30 FPS: comece por resolução/escala de renderização e predefinição gráfica Baixa/Média; depois suba um item por vez.');
  } else if (s.avgFps < 60 && !tips.length) {
    tips.push('Para chegar perto de 60 FPS, reduza primeiro sombras, reflexos e oclusão de ambiente, que costumam custar mais que texturas.');
  }
  if (!tips.length) tips.push('Desempenho equilibrado. Se quiser mais FPS, reduza sombras/reflexos; se quiser mais qualidade, há margem para subir um nível gráfico e comparar na próxima sessão.');
  return tips;
}
module.exports = { parsePresentMonCsv, summarizeFrames, performanceTips, splitCsvLine };
