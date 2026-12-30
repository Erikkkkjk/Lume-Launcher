// Varredura de jogos instalados fora das lojas: heurísticas puras sobre
// entradas de desinstalação do registro e listagens de pastas.
//
// Filosofia anti-falso-positivo (feedback do Erik: "jogo que nem é jogo"):
// entrada de registro sozinha NÃO vira jogo. Só entra com sinal forte —
// pasta de jogos (Games/Jogos/...) = confiança alta; ou tamanho grande +
// exe do DisplayIcon dentro da pasta casando com o nome = média (e mesmo
// assim o main ainda exige match na Steam no modo strict). Jogo de verdade
// em C:\Games\X entra mesmo sem DisplayIcon/tamanho no registro.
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
// Publisher de utilitário (só p/ confiança média; publisher de jogo como
// Valve/Epic/Ubisoft NÃO entra aqui).
const UTILITY_PUBLISHER = /(adobe|google|mozilla|microsoft|apple|bytedance|capcut|canva|figma|notion|obs project|streamlabs|voicemod|logitech|razer|corsair|nvidia|intel|realtek|dell|lenovo|kaspersky|avast|norton|mcafee|bitdefender|malwarebytes|nordvpn|expressvpn|surfshark|videolan|jetbrains|docker|oracle|cisco|citrix|vmware|teamviewer|anydesk|dropbox|zoom|slack|telegram|spotify)/i;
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
const GB = 1024 * 1024 * 1024;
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
function exeMatchesName(exePath, gameName) {
  const base = normalizeName(path.win32.basename(String(exePath || ''), '.exe')).replace(/ /g, '');
  return exeNameMatch(base, gameName);
}
// Candidatas do registro: só com sinais adicionais (ver cabeçalho). Devolve
// {name, installLocation, executable, sizeBytes, publisher, signals,
// confidence}. executable só vem preenchido se o DisplayIcon for um exe
// plausível DENTRO da pasta (senão o main escolhe com pickExe).
function registryCandidates(entries) {
  const out = [];
  for (const e of entries || []) {
    const name = cleanDisplayName(e.displayName);
    if (!name || e.systemComponent || e.parentKeyName || NOT_GAME.test(name)) continue;
    const sizeBytes = e.estimatedSizeKB ? e.estimatedSizeKB * 1024 : null;
    if (sizeBytes != null && sizeBytes < 50 * 1024 * 1024) continue; // <50MB conhecido: não é jogo
    const iconExe = /\.exe$/i.test(e.displayIcon || '')
      && !isBadExe(path.win32.basename(e.displayIcon)) ? e.displayIcon : '';
    const installLocation = String(e.installLocation || (iconExe ? path.win32.dirname(iconExe) : ''))
      .replace(/\\+$/, '');
    if (!installLocation || !/^[a-z]:\\/i.test(installLocation + '\\')) continue;
    if (/^[a-z]:$/i.test(installLocation)) continue; // raiz do disco
    if (/\\(windows|common files|programdata)(\\|$)/i.test(installLocation)) continue;
    if (NOT_GAME.test(path.win32.basename(installLocation))) continue;
    const exeInside = iconExe
      && iconExe.toLowerCase().startsWith(installLocation.toLowerCase() + '\\');
    const signals = [];
    let confidence = '';
    if (isGameDirPath(installLocation)) {
      confidence = 'high'; signals.push('games-folder');
    } else if (sizeBytes != null && sizeBytes >= GB && exeInside
      && exeMatchesName(iconExe, name)
      && !UTILITY_PUBLISHER.test(e.publisher || '')) {
      confidence = 'medium';
      signals.push('size>=1gb', 'icon-exe-inside', 'exe-name-match');
    }
    if (!confidence) continue; // sem sinal: registro sozinho não vira jogo
    if (sizeBytes != null && sizeBytes >= GB && !signals.includes('size>=1gb')) signals.push('size>=1gb');
    if (exeInside && exeMatchesName(iconExe, name) && !signals.includes('exe-name-match')) {
      signals.push('icon-exe-inside', 'exe-name-match');
    }
    out.push({ name, installLocation, executable: exeInside ? iconExe : '',
      sizeBytes, publisher: e.publisher || '', signals, confidence });
  }
  return out;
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
    else if (cand.startsWith(target) || target.startsWith(cand)) score = 0.9;
    else {
      const a = new Set(target.split(' ')), b = new Set(cand.split(' '));
      const hit = [...a].filter(w => b.has(w)).length;
      score = hit / Math.max(a.size, b.size);
    }
    if (!best || score > best.score) best = { appid: String(item.id), name: item.name, score };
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
module.exports = {
  normalizeName, NOT_GAME, isBadExe, parseRegUninstall, cleanDisplayName,
  isGameDirPath, registryCandidates, pickExe, isBadFolder, pickSteamSearchMatch,
  removedKey, isRemoved, dedupeGames,
};
