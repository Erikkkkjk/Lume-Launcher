// Varredura de jogos instalados fora das lojas: heurísticas puras sobre
// listagens de pastas de jogos conhecidas.
//
// Filosofia anti-falso-positivo (feedback do Erik: "continua aparecendo
// jogos aleatorios"): o registro de desinstalação NÃO é mais fonte de
// jogos. Só entram na varredura subpastas das pastas de jogos conhecidas
// (\Games, \Jogos, \Game nos discos e %USERPROFILE%\Games|Jogos) com
// exe válido. Steam/Epic locais, contas sincronizadas e adição manual
// são outras fontes, fora daqui. A remoção lembrada (blacklist) continua
// valendo e um rescan SUBSTITUI os resultados antigos (replaceScanGames):
// falso positivo de uma versão anterior some no próximo rescan.
const path = require('path');

function normalizeName(name) {
  return String(name || '').toLowerCase()
    .replace(/[™®©]/g, '').replace(/&/g, ' and ')
    .replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(game of the year|goty|definitive|complete|ultimate|deluxe|gold|special|enhanced|remastered)? ?edition\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
// Programas que não são jogos (nome no registro/pasta). Fronteiras de palavra
// importam: "SteamWorld Dig", "Assassin's Creed Unity/Origins" e "Driver: San
// Francisco" são jogos e NÃO podem cair aqui. Wallpaper Engine também fica
// (é app da Steam; a loja decide). Emulador não é jogo: fora da varredura
// automática (o usuário adiciona manual se quiser).
const NOT_GAME = new RegExp([
  // exatos ambíguos (só o nome inteiro)
  '^(signal|arc|brave|opera|edge|element|everything|atom|mame|unity|git|docker|eclipse|ares|amd|sunshine|heroic)$',
  // sistema / runtimes / drivers
  'microsoft(?!\\s+(flight simulator|age of empires|forza|halo|gears|minecraft))',
  'visual c\\+\\+', 'redistributable', '\\.net\\b', 'directx', '\\bruntime\\b',
  '(graphics|display|audio|network|device|chipset)\\s+drivers?\\b',
  'driver\\s+(update|booster|easy|pack|installer)', 'nvidia', 'amd software',
  'amd adrenalin', 'geforce', 'intel\\b', 'realtek', 'java\\b', 'python',
  'node\\.js', 'openjdk', '\\bjre\\b', '\\bjdk\\b', 'webview', 'vcredist',
  'physx', 'openal', '\\bxna\\b', 'vulkan (runtime|sdk)', '\\bsdk\\b',
  'update for', 'security update', 'hotfix', 'windows\\b', 'onedrive',
  'easy anti-cheat', 'battleye', 'anti-?cheat', 'riot vanguard',
  // navegadores
  'google chrome', 'chromium', 'mozilla', 'firefox', 'waterfox', 'librewolf',
  'tor browser', 'brave browser', 'opera (gx|browser)', 'vivaldi',
  'microsoft edge',
  // chat / comunicação
  'discord', 'slack\\b', 'telegram', 'whatsapp', 'skype', 'microsoft teams',
  'zoom\\b', 'guilded', 'teamspeak', 'mumble', 'ventrilo', 'signal (desktop|messenger)',
  // mídia / players / streaming
  'spotify', 'tidal\\b', 'deezer', 'itunes', 'apple music', 'vlc\\b', '\\bmpv\\b',
  'potplayer', 'kmplayer', 'gom player', 'media player classic', 'plex\\b',
  'kodi\\b', 'jellyfin', 'foobar2000', 'winamp', 'k-lite', 'codec',
  'obs studio', '\\bobs\\b', 'streamlabs', 'voicemod', 'xsplit', 'elgato',
  'stream deck', 'bandicam', 'fraps\\b', 'camtasia', 'snagit', 'sharex',
  'greenshot', 'lightshot', 'parsec\\b', 'moonlight', 'anydesk', 'teamviewer',
  // criação / edição / produtividade
  'adobe', 'photoshop', 'premiere', 'after effects', 'illustrator', 'indesign',
  'lightroom', 'davinci resolve', 'filmora', 'vegas pro', 'audacity',
  'gimp\\b', 'krita', 'paint\\.net', 'inkscape', 'handbrake', 'ffmpeg',
  'shotcut', 'kdenlive', 'capcut', 'canva', 'figma', 'notion\\b', 'obsidian',
  'evernote', 'todoist', 'trello', 'asana', 'clickup', 'blender',
  'libreoffice', 'openoffice', 'wps office', 'microsoft 365', 'outlook',
  'onenote', 'powerpoint', '\\boffice\\b',
  // launchers / lojas (o jogo dentro da pasta deles é outra história)
  '\\bsteam\\b', 'epic games', '\\borigin\\b', 'ea app', 'ubisoft( connect)?',
  'battle\\.net', 'gog galaxy', 'rockstar games( launcher)?',
  'riot (client|games)', 'amazon games', 'heroic games launcher',
  'playnite', 'launchbox', 'itch\\.io', 'hydra launcher', 'xbox\\b',
  'minecraft launcher',
  // dev
  'visual studio', 'vscode', 'intellij', 'jetbrains', 'android studio',
  'github desktop', 'git for windows', 'docker desktop', 'postman',
  'sublime text', 'notepad', 'eclipse ide', 'netbeans', 'pycharm', 'webstorm',
  'phpstorm', 'goland', 'datagrip', 'unity hub', 'unreal engine',
  'godot engine',
  // antivírus / utilitários / hardware
  'antivirus', 'kaspersky', 'avast', 'avg\\b', 'malwarebytes', 'norton',
  'mcafee', 'bitdefender', 'eset\\b', 'avira', 'windows defender',
  'crowdstrike', 'ccleaner', 'revo uninstaller', 'iobit', 'winrar', '7-zip',
  'peazip', 'bandizip', 'dropbox', 'google drive', 'icloud',
  'logitech', 'razer', 'corsair', 'steelseries', 'msi afterburner',
  'rivatuner', 'hwinfo', 'hwmonitor', 'cpu-z', 'cpuz', 'gpu-z', 'gpuz',
  'crystaldisk', 'speccy', 'aida64', 'presentmon',
  // vpn / torrent
  'nordvpn', 'expressvpn', 'surfshark', 'proton ?vpn', 'windscribe',
  'cyberghost', 'private internet access', 'mullvad', 'tailscale', 'hamachi',
  '\\bvpn\\b', 'utorrent', 'µtorrent', 'qbittorrent', 'bittorrent',
  'transmission', 'deluge', 'bitcomet',
  // emuladores (não são jogos; adição manual continua possível)
  'dolphin', 'pcsx2', 'rpcs3', 'yuzu', 'ryujinx', 'cemu\\b', 'retroarch',
  'ppsspp', 'duckstation', 'citra', 'melon ?ds', 'xenia', 'vita3k',
  'shadps4', 'pcsx\\b', 'emulator',
].join('|'), 'i');
// Exe que nunca é o jogo (nem casando com o nome).
const HARD_BAD_EXE = /(unins|uninstall|setup|install|crash|crashpad|report|updater|update|redist|vcredist|dxsetup|directx|dotnet|prereq|bootstrap|diagnostic|cef|webhelper|webview|easyanticheat|battleye|anticheat|anti-cheat|vanguard|presentmon)/i;
// Exe ajudante: fora, exceto se for exatamente o nome do jogo (jogo chamado
// "Agent"/"Monitor" com exe homônimo continua valendo).
const SOFT_BAD_EXE = /(helper|launcher|config|settings|editor|server|dedicated|benchmark|support|service|tray|agent|monitor|overlay|guard|watchdog|telemetry|analytics|sentry|bugreport|errorreport|patcher|downloader|activation|license|readme|manual|stress)/i;
const BAD_EXE = new RegExp(`${HARD_BAD_EXE.source}|${SOFT_BAD_EXE.source}`, 'i');
function isBadExe(name) { return BAD_EXE.test(String(name || '')); }

// Pasta de jogos = sinal forte: segmento Games/Jogos/Game/Jogo (ou contendo
// "games"/"jogos" como palavra, ex.: "Epic Games", "Jogos Instalados") que
// não seja o último segmento (a pasta do jogo fica dentro dela).
function isGameDirPath(p) {
  const segs = String(p || '').split(/[\\/]+/).filter(Boolean);
  return segs.slice(0, -1).some(s =>
    /^(games|jogos|game|jogo)$/i.test(s)
    || /\b(games|jogos)\b/i.test(s)
    || /^xboxgames$/i.test(s));
}

// Saída de `reg query <chave> /s`: blocos HKEY_... + valores indentados.
function parseRegUninstall(text) {
  const entries = [];
  let cur = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^HKEY_/i.test(line.trim())) { cur = { key: line.trim() }; entries.push(cur); continue; }
    const m = line.match(/^\s{2,}(\S+)\s+REG_(?:SZ|EXPAND_SZ|DWORD)\s+(.*)$/);
    if (m && cur) cur[m[1]] = m[2].trim();
  }
  return entries.map(e => ({
    key: e.key, displayName: e.DisplayName || '',
    installLocation: (e.InstallLocation || '').replace(/^"|"$/g, ''),
    displayIcon: (e.DisplayIcon || '').replace(/^"|"$/g, '').replace(/,-?\d+$/, ''),
    uninstallString: e.UninstallString || '', publisher: e.Publisher || '',
    estimatedSizeKB: e.EstimatedSize ? parseInt(e.EstimatedSize, 16) || 0 : 0,
    systemComponent: e.SystemComponent === '0x1',
    parentKeyName: e.ParentKeyName || '',
  }));
}
function cleanDisplayName(name) {
  return String(name || '').replace(/\s+v?\d+(\.\d+){1,3}\s*$/i, '').replace(/\s+/g, ' ').trim();
}
// Exe casa com o nome do jogo: igual/contido, ou iniciais (bg3.exe =
// Baldur's Gate 3, rdr2.exe = Red Dead Redemption 2, com sufixo tipo dx11).
function exeNameMatch(base, gameName) {
  const target = normalizeName(gameName).replace(/ /g, '');
  if (!base || !target) return false;
  if (base === target || target.includes(base) || base.includes(target)) return true;
  const initials = normalizeName(gameName).split(' ')
    .filter(w => w.length > 1 || /^\d+$/.test(w)).map(w => w[0]).join('');
  return initials.length >= 3 && (base === initials || base.startsWith(initials));
}
// REMOVIDO como fonte (v0.4.3, feedback do Erik): candidatos do registro
// de desinstalação traziam "jogos aleatórios" mesmo com heurísticas de
// confiança. A função fica só para compatibilidade de assinatura com o
// main (que pode parar de consultar o registro e apagar o loop de
// regQueryAll): retorna SEMPRE vazio, qualquer que seja a entrada.
// parseRegUninstall idem: mantido exportado, sem uso na varredura.
function registryCandidates(_entries) {
  return [];
}
// Pastas de jogos conhecidas: únicas raízes da varredura fora das lojas.
function knownGameFolderRoots(env = {}, drives = ['C', 'D', 'E', 'F']) {
  const roots = [];
  for (const d of drives || []) {
    for (const name of ['Games', 'Jogos', 'Game']) roots.push(`${d}:\\${name}`);
  }
  const profile = env.USERPROFILE || env.UserProfile || '';
  if (profile) {
    roots.push(path.win32.join(profile, 'Games'), path.win32.join(profile, 'Jogos'));
  }
  return [...new Set(roots)];
}
function isKnownGameFolderRoot(root) {
  return /(^|\\)(games|jogos|game)$/i.test(String(root || '').replace(/\\+$/, ''));
}
function isUnderKnownGameFolder(installLocation, roots = knownGameFolderRoots(process.env)) {
  const loc = String(installLocation || '').replace(/\/+$/, '').toLowerCase();
  if (!loc) return false;
  return (roots || []).some(r => {
    const root = String(r || '').replace(/\\+$/, '').toLowerCase();
    return root && loc.startsWith(root + '\\') && loc.length > root.length + 1;
  });
}
// Candidata de uma subpasta de pasta de jogos conhecida (ou null).
// O main ainda resolve o exe com pickExe; sem exe válido, não entra.
function gameFolderCandidate(root, folderName, removed = []) {
  const name = cleanDisplayName(folderName);
  if (!name || !isKnownGameFolderRoot(root) || isBadFolder(folderName)) return null;
  const cand = { name, installLocation: path.win32.join(root, folderName),
    executable: '', sizeBytes: null, source: 'scan', category: 'direct',
    signals: ['games-folder'], confidence: 'high' };
  return isRemoved(cand, removed) ? null : cand;
}
// Escolhe o exe principal numa listagem [{name,size}] da pasta do jogo.
// Exe pequeno (<512KB) que não casa com o nome é descartado (ajudante);
// tamanho desconhecido não descarta (listagem pode não ter stat).
function pickExe(files, gameName) {
  const target = normalizeName(gameName).replace(/ /g, '');
  const scored = (files || []).filter(f => /\.exe$/i.test(f.name))
    .map(f => {
      const base = normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, '');
      const nameMatch = exeNameMatch(base, gameName);
      let score = Math.min(40, Math.log10((f.size || 0) + 1) * 5);
      if (nameMatch) score += 60;
      if (/-win64-shipping$|_win64$|64$/.test(base)) score += 10;
      return { ...f, score, nameMatch };
    })
    .filter(f => !HARD_BAD_EXE.test(f.name)
      && !(SOFT_BAD_EXE.test(f.name) && normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, '') !== target)
      && !(typeof f.size === 'number' && f.size < 512 * 1024 && !f.nameMatch))
    .sort((a, b) => b.score - a.score);
  return scored.length ? scored[0] : null;
}
function isBadFolder(name) {
  const n = String(name || '').trim();
  return NOT_GAME.test(n)
    || /^(common files|windowsapps|modifiablewindowsapps|program files( \(x86\))?|programdata|appdata|local|roaming|system32|syswow64|temp|tmp|cache|logs?|crashpad|crash reports|shadercache|gpucache|code cache|service worker|blob_storage|saved games|documents|downloads|desktop|pictures|music|videos|\$recycle\.bin|system volume information|recovery|perflogs|bin|lib|data|assets|content|engine|plugins|redist|_commonredist|support|extras)$/i.test(n);
}
// Match na busca da loja Steam (storesearch): só com confiança razoável.
// Além do nome normalizado, aceita sigla pelas iniciais ("ZZZ" =
// Zenless Zone Zero, "cs2" = Counter-Strike 2). Devolve também as artes
// que a busca já traz (tiny_image/header_image): em jogo pós-migração da
// CDN (ex.: ZZZ, appid 4162040) a arte vive num caminho com hash que só
// aparece nessas URLs — o appid sozinho não monta a capa.
function nameInitials(normalized) {
  return normalized.split(' ').filter(Boolean).map(w => (/^\d+$/.test(w) ? w : w[0])).join('');
}
function pickSteamSearchMatch(name, items) {
  const target = normalizeName(name);
  if (!target) return null;
  let best = null;
  for (const item of items || []) {
    if (!item || !item.id || (item.type && item.type !== 'app')) continue;
    const cand = normalizeName(item.name);
    if (!cand) continue;
    let score = 0;
    if (cand === target) score = 1;
    else if (nameInitials(cand) === target.replace(/ /g, '')
      || nameInitials(target) === cand.replace(/ /g, '')) {
      // Sigla só vale com 3+ caracteres ("zzz"); "go" casaria com qualquer um.
      if (target.replace(/ /g, '').length >= 3) score = 0.95;
    } else if (cand.startsWith(target) || target.startsWith(cand)) score = 0.9;
    else {
      const a = new Set(target.split(' ')), b = new Set(cand.split(' '));
      const hit = [...a].filter(w => b.has(w)).length;
      score = hit / Math.max(a.size, b.size);
    }
    if (!best || score > best.score) {
      best = { appid: String(item.id), name: item.name, score,
        tinyImage: item.tiny_image || item.tinyImage || '',
        headerImage: item.header_image || item.headerImage || '' };
    }
  }
  return best && best.score >= 0.85 ? best : null;
}
function removedKey(g) {
  return { id: g.id || '', name: normalizeName(g.name),
    path: String(g.installLocation || g.executable || '').toLowerCase() };
}
function isRemoved(game, removed) {
  const k = removedKey(game);
  return (removed || []).some(r => (r.id && r.id === k.id)
    || (r.path && k.path && r.path === k.path)
    || (r.name && r.name === k.name && game.source === 'scan'));
}
// Mescla listas por prioridade (loja > conta > manual > scan), sem duplicar
// por id, nome normalizado, pasta ou exe. Vale a primeira ocorrência.
function dedupeGames(lists, removed = []) {
  const seen = new Set(), out = [];
  for (const list of lists) for (const g of list || []) {
    if (!g || !g.name || isRemoved(g, removed)) continue;
    const keys = [g.id, `n:${normalizeName(g.name)}`,
      g.installLocation ? `p:${g.installLocation.toLowerCase()}` : '',
      g.executable ? `e:${g.executable.toLowerCase()}` : ''].filter(Boolean);
    if (keys.some(k => seen.has(k))) continue;
    keys.forEach(k => seen.add(k));
    out.push(g);
  }
  return out;
}
// Rescan substitui, nunca acumula: o resultado é só `next` filtrado
// (pasta de jogos conhecida, fora da blacklist, sem exe ajudante),
// ignorando `previous` — aleatório antigo que não está em `next` some.
// De `previous` só se herda arte/appid do MESMO jogo (mesmo id ou exe),
// para não buscar capa de novo à toa.
function replaceScanGames(previous, next, opts = {}) {
  const removed = opts.removed || [];
  const roots = opts.roots || knownGameFolderRoots(opts.env || process.env);
  const prevByKey = new Map();
  for (const g of previous || []) {
    if (!g) continue;
    if (g.id) prevByKey.set(g.id, g);
    if (g.executable) prevByKey.set(`e:${g.executable.toLowerCase()}`, g);
  }
  const seen = new Set(), out = [];
  for (const g of next || []) {
    if (!g || !g.name || isRemoved(g, removed)) continue;
    if (!isUnderKnownGameFolder(g.installLocation, roots)) continue;
    if (isBadFolder(path.win32.basename(String(g.installLocation).replace(/\\+$/, '')))) continue;
    if (g.executable && isBadExe(path.win32.basename(g.executable))) continue;
    const key = (g.executable || g.installLocation || g.id || g.name).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const prev = prevByKey.get(g.id)
      || (g.executable ? prevByKey.get(`e:${g.executable.toLowerCase()}`) : null);
    const merged = { ...g };
    if (prev) {
      if (!merged.appid && prev.appid) merged.appid = prev.appid;
      for (const f of ['cover', 'header', 'hero', 'capsule', 'logo',
        'coverCandidates', 'heroCandidates', 'headerCandidates']) {
        if ((!merged[f] || (Array.isArray(merged[f]) && !merged[f].length)) && prev[f]) {
          merged[f] = prev[f];
        }
      }
    }
    out.push(merged);
  }
  return out;
}
module.exports = {
  normalizeName, NOT_GAME, isBadExe, parseRegUninstall, cleanDisplayName,
  isGameDirPath, registryCandidates, pickExe, isBadFolder, pickSteamSearchMatch,
  knownGameFolderRoots, isKnownGameFolderRoot, isUnderKnownGameFolder,
  gameFolderCandidate, replaceScanGames,
  removedKey, isRemoved, dedupeGames,
};
