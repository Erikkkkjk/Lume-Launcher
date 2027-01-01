// Jogo aberto fora do launcher (v0.5.2): processo de jogo conhecido
// rodando sem sessão ativa vira sessão externa (tempo/FPS/overlay
// iguais aos de quem abriu pelo launcher). Lógica pura: quem lista
// processos e guarda o estado entre leituras é o main. Conservador —
// helper/anticheat/launcher de loja nunca conta como jogo, e jogo sem
// caminho conhecido (só appid) não casa por chute.
const { classifyHelperProcess, isOwnProcess, normalizeProcess } = require('./session');
const { str, nowMs, fin, values, entries, exeSet } = require('./text');

const norm = p => str(p).replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
const base = p => norm(p).split('\\').pop() || '';
// Nomes genéricos demais p/ casar só pelo nome (sem caminho do processo)
// e pastas genéricas demais p/ casar só por estar dentro delas.
const GENERIC_EXE = exeSet('game|main|start|play|client|app|win64|shipping');
const GENERIC_DIR = new Set('games|jogos|steamapps|common|program files|program files (x86)|downloads|desktop'.split('|'));
const STORE_EXE = exeSet('steam|epicgameslauncher|gog galaxy|galaxyclient|riotclientservices|battle.net|eadesktop|ubisoftconnect|upc|hydra');

const gameExe = g => norm(g.exePath || g.executable || g.exe || '');
const gameDir = g => norm(g.installDir || g.installLocation || g.installPath || '');

// processes: [{pid,name,path}] (aceita também formato CIM do session).
// games: [{id, exePath?, installDir?, appid?}]. activeIds: Set/array de
// ids em sessão aberta PELO launcher (externo já contando NÃO entra
// aqui — ele precisa continuar casando p/ nextExternalState manter).
// Devolve [{gameId, pid, exePath}], no máximo um por jogo: exe exato
// ganha de exe dentro da pasta, que ganha de nome sem caminho.
function matchExternalGame(processes, games, activeIds) {
  const active = new Set(activeIds || []);
  const procs = (processes || []).map(normalizeProcess).filter(Boolean)
    .filter(p => !STORE_EXE.has(p.name.toLowerCase())
      && !isOwnProcess(p) && !classifyHelperProcess(p));
  const out = [];
  for (const game of games || []) {
    if (!game || !game.id || active.has(game.id)) continue;
    const exe = gameExe(game), dir = gameDir(game), exeBase = base(exe);
    const dirOk = dir && dir.split('\\').length >= 3 && !GENERIC_DIR.has(base(dir));
    let best = null; // {rank, match}
    for (const p of procs) {
      const path = norm(p.executablePath);
      let rank = 0;
      if (exe && path && path === exe) rank = 3;
      else if (dirOk && path && path.startsWith(`${dir}\\`)) rank = 2;
      else if (exe && !path && p.name.toLowerCase() === exeBase
        && !GENERIC_EXE.has(exeBase) && exeBase.length >= 5) rank = 1;
      if (rank && (!best || rank > best.rank)) {
        best = { rank, match: { gameId: game.id, pid: p.pid,
          exePath: p.executablePath || game.exePath || game.executable || '' } };
        if (rank === 3) break;
      }
    }
    if (best) out.push(best.match);
  }
  return out;
}

// Estado entre leituras: prev é o `state` da chamada anterior (ou null).
// Sessão externa começa na 1ª leitura com processo e só termina após 2
// leituras seguidas sem ele (listagem falha/piscada não encerra nem
// duplica). Devolve {state, started, ended, active}; sessão encerrada
// traz endedAt = última leitura em que o processo foi visto.
function nextExternalState(prev, matches, now) {
  const at = fin(now) ? now : nowMs();
  const sessions = { ...((prev && prev.sessions) || {}) };
  const started = [], ended = [];
  const seen = new Set();
  for (const m of matches || []) {
    if (!m || !m.gameId) continue;
    seen.add(m.gameId);
    const cur = sessions[m.gameId];
    if (cur) {
      sessions[m.gameId] = { ...cur, pid: m.pid, exePath: m.exePath || cur.exePath,
        lastSeenAt: at, misses: 0 };
    } else {
      const session = { gameId: m.gameId, pid: m.pid, exePath: m.exePath || '',
        startedAt: at, lastSeenAt: at, misses: 0 };
      sessions[m.gameId] = session;
      started.push(session);
    }
  }
  for (const [gameId, s] of entries(sessions)) {
    if (seen.has(gameId)) continue;
    if (s.misses + 1 >= 2) {
      ended.push({ ...s, endedAt: s.lastSeenAt });
      delete sessions[gameId];
    } else {
      sessions[gameId] = { ...s, misses: s.misses + 1 };
    }
  }
  return { state: { sessions }, started, ended, active: values(sessions) };
}

module.exports = { matchExternalGame, nextExternalState };
