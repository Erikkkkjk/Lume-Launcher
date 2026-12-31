// Varredura de jogos instalados fora das lojas.
//
// Filosofia anti-falso-positivo (feedback do Erik: "continua aparecendo
// jogos aleatorios"): o registro de desinstalação NÃO é fonte de jogos.
// v0.4.5 (feedback: "jogos do Hydra numa pasta no C: não acha"): a
// varredura olha qualquer pasta de primeiro nível dos discos, EXCETO
// pastas do sistema (Windows, Program Files, ProgramData, Users,
// $Recycle.Bin...), descendo 2-3 níveis (C:\Hydra\Moon Sweepers,
// C:\Downloads\Hydra\Moon Sweepers) e só aceita pasta com sinais fortes
// de jogo (exe que casa com o nome + dados do jogo ao lado / tamanho
// condizente / marcadores de engine ou emulador). Pasta de jogos
// conhecida (\Games, \Jogos, \Hydra) baixa um pouco a régua, nunca
// dispensa exe válido. A remoção lembrada continua valendo e um rescan
// SUBSTITUI os resultados antigos (replaceScanGames).
const fs = require('fs');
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
  'greenshot', 'lightshot', 'parsec\\b', '\\bmoonlight\\b', 'anydesk', 'teamviewer',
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
  'playnite', 'launchbox', 'itch\\.io', 'hydra launcher', '^hydra$', 'xbox\\b',
  'minecraft launcher', '^lume launcher$',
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
// Nome limpo da pasta/exe de jogo baixado: tira tags de repack/grupo,
// versão, separadores e separa CamelCase ("MoonSweepers" -> "Moon
// Sweepers", "Stardew.Valley" -> "Stardew Valley") p/ casar na loja.
function cleanGameFolderName(name) {
  let s = String(name || '').replace(/\.exe$/i, '');
  s = s.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
  s = s.replace(/[-_. ]+(fitgirl( repack)?|dodi( repack)?|codex|rune|empress|onlinefix|skidrow|hoodlum|razor1911|flt|ali213|3dm(game)?|gog|steam|epic|repack|multi\d*|x64|win64|windows|portable)$/i, '');
  s = s.replace(/[-_. ]+v?\d+(\.\d+){1,3}.*$/i, '');
  s = s.replace(/[_]+/g, ' ').replace(/\.(?=[A-Za-z])/g, ' ');
  s = s.replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2').replace(/(\d)([a-zA-Z])/g, '$1 $2');
  s = s.replace(/\s+/g, ' ').trim();
  return cleanDisplayName(s) || String(name || '').trim();
}
// Variantes p/ buscar arte/appid pelo nome, da mais limpa à crua.
function searchNameVariants(name) {
  const out = [];
  const add = v => { const s = String(v || '').trim(); if (s && !out.some(x => x.toLowerCase() === s.toLowerCase())) out.push(s); };
  add(cleanGameFolderName(name));
  add(cleanDisplayName(name));
  add(String(name || '').replace(/[_.-]+/g, ' ').replace(/\s+/g, ' '));
  add(name);
  return out;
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
  return /(^|\\)(games|jogos|game|hydra)$/i.test(String(root || '').replace(/\\+$/, ''));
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
  const name = cleanGameFolderName(folderName);
  if (!name || !isKnownGameFolderRoot(root) || isBadFolder(folderName)) return null;
  const cand = { name, installLocation: path.win32.join(root, folderName),
    executable: '', sizeBytes: null, source: 'scan', category: 'direct',
    signals: ['games-folder'], confidence: 'high' };
  return isRemoved(cand, removed) ? null : cand;
}
// Escolhe o exe principal numa listagem [{name,size}] da pasta do jogo.
// Exe pequeno (<512KB) que não casa com o nome é descartado (ajudante);
// tamanho desconhecido não descarta (listagem pode não ter stat).
function pickExe(files, gameName, opts = {}) {
  const target = normalizeName(gameName).replace(/ /g, '');
  const scored = (files || []).filter(f => /\.exe$/i.test(f.name))
    .map(f => {
      const base = normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, '');
      const nameMatch = exeNameMatch(base, gameName);
      let score = Math.min(40, Math.log10((f.size || 0) + 1) * 5);
      if (nameMatch) score += 60;
      if (/-win64-shipping$|_win64$|64$/.test(base)) score += 10;
      // Exe na raiz da pasta do jogo vence exe enterrado em subpasta
      // (Binaries\Win64 é o caminho normal do Unreal: sem penalidade).
      const rel = String(f.rel || '');
      if (rel.includes('\\') && !/(^|\\)(binaries|win64|content)(\\|$)/i.test(rel)) score -= 15;
      return { ...f, score, nameMatch };
    })
    .filter(f => !HARD_BAD_EXE.test(f.name)
      && !(SOFT_BAD_EXE.test(f.name) && normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, '') !== target)
      // Relaxado (pasta de downloads do Hydra): exe pequeno/genérico
      // vale; instalador/redistribuível/ajudante continua fora acima.
      && !(!opts.relaxed && typeof f.size === 'number' && f.size < 512 * 1024 && !f.nameMatch))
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
  const target = normalizeName(cleanGameFolderName(name));
  if (!target) return null;
  const targetFlat = target.replace(/ /g, '');
  let best = null;
  for (const item of items || []) {
    // DLC/pacote nunca é o jogo base, mesmo com nome idêntico.
    if (!item || !item.id || (item.type && item.type !== 'app')) continue;
    const cand = normalizeName(item.name);
    if (!cand) continue;
    let score = 0;
    // "moonsweepers" (pasta) == "Moon Sweepers" (loja): sem espaços.
    if (cand === target || cand.replace(/ /g, '') === targetFlat) score = 1;
    else if (nameInitials(cand) === target.replace(/ /g, '')
      || nameInitials(target) === cand.replace(/ /g, '')) {
      // Sigla só vale com 3+ caracteres ("zzz"); "go" casaria com qualquer um.
      if (target.replace(/ /g, '').length >= 3) score = 0.95;
    } else if (cand.startsWith(target) || target.startsWith(cand)
      || cand.replace(/ /g, '').startsWith(targetFlat)
      || targetFlat.startsWith(cand.replace(/ /g, ''))) score = 0.9;
    else {
      const a = new Set(target.split(' ')), b = new Set(cand.split(' '));
      const hit = [...a].filter(w => b.has(w)).length;
      score = hit / Math.max(a.size, b.size);
    }
    if (!best || score > best.score) {
      best = { appid: String(item.id), name: item.name, score, type: 'app', isDlc: false,
        tinyImage: item.tiny_image || item.tinyImage || '',
        headerImage: item.header_image || item.headerImage || '',
        capsuleImage: item.capsule_image || item.capsuleImage || '' };
    }
  }
  return best && best.score >= 0.85 ? best : null;
}
// ---------- Varredura ampla dos discos (v0.4.5) ----------
// Pastas de primeiro nível que NUNCA são varridas (sistema/lojas que já
// têm fonte própria). "Users" genérico fora: o perfil entra só pelas
// pastas Games/Jogos conhecidas.
const SYSTEM_FIRST_LEVEL = new Set([
  'windows', 'program files', 'program files (x86)', 'programdata',
  'users', '$recycle.bin', 'system volume information', 'recovery',
  'perflogs', 'boot', 'efi', 'msocache', 'config.msi', 'onedrivetemp',
  'intel', 'amd', 'nvidia', 'dell', 'hp', 'lenovo', 'drivers', 'driverstore',
  'found.000', 'documents and settings', 'arquivos de programas',
  'arquivos de programas (x86)', 'dados de aplicativos',
]);
function isSystemFolderName(name) {
  return SYSTEM_FIRST_LEVEL.has(String(name || '').trim().toLowerCase());
}
const CONTAINER_FOLDER = /^(games|jogos|game|jogo|hydra|downloads?|baixados|repacks?|steam|epic games|gog games|xboxgames|biblioteca|library|instalados|installed)$/i;
function isContainerFolderName(name) {
  const n = String(name || '').trim();
  return CONTAINER_FOLDER.test(n) || /\b(games|jogos|hydra)\b/i.test(n);
}
function isExcludedScanPath(p, env = {}) {
  const segs = String(p || '').split(/[\\/]+/).filter(Boolean);
  if (!segs.length) return true;
  const lower = segs.map(s => s.toLowerCase());
  // Perfil do usuário: só Games/Jogos dentro dele (Users genérico, não).
  const profile = String(env.USERPROFILE || '').split(/[\\/]+/).filter(Boolean)
    .map(s => s.toLowerCase());
  if (profile.length && profile.every((s, i) => lower[i] === s)) {
    const rest = lower.slice(profile.length);
    return !(rest.length >= 2 && /^(games|jogos)$/.test(rest[0]));
  }
  if (lower.length >= 2 && isSystemFolderName(segs[1])) return true;
  if (lower.includes('steamapps')) return true; // biblioteca Steam tem fonte própria
  if (lower.includes('epic games')) return true; // idem Epic
  if (lower.some(s => s === 'appdata' || s === '$recycle.bin'
    || s === 'system volume information')) return true;
  return false;
}
// Subpastas de dados do jogo: não descer procurando outro jogo dentro.
const SKIP_DESCEND = /^(bin|binaries|lib|libs|data|assets|content|engine|plugins|saved|save|saves|logs?|cache|temp|tmp|redist|_commonredist|directx|dotnet|support|extras|crashpad|shadercache|steam_settings|www|renpy|node_modules|\.git)$/i;
const DATA_FILE = /\.(pak|pck|assets|arc|wad|big|rpf|vpk|bsp|utoc|ucas|forge|bink|bk2|usm|dat|bin|ogg|bank)$/i;
const ENGINE_FILE = /^(unityplayer\.dll|gameassembly\.dll|steam_api(64)?\.dll|steam_appid\.txt|onlinefix\.ini|smartsteamemu\.ini|goldberg.*|cream_api\.ini)$/i;
// Pontua uma pasta candidata a jogo a partir da listagem (recursiva
// rasa) dela. files: [{name,size,rel}] rel = caminho relativo com \.
// Devolve {isGame, score, signals, exe, sizeBytes, name}.
function scoreGameFolder({ folderName, files = [], dirs = [], parentName = '',
  relaxed = false, hydraFolder = false } = {}) {
  const name = cleanGameFolderName(folderName);
  const signals = [];
  if (!name || isBadFolder(folderName) || isContainerFolderName(folderName)
    || isSystemFolderName(folderName)) {
    return { isGame: false, score: 0, signals: ['pasta-excluida'], exe: null, sizeBytes: null, name };
  }
  // Biblioteca de loja dentro (steamapps) ou subpastas que são jogos:
  // isto é contêiner, não jogo — descer, não aceitar aqui.
  if (dirs.some(d => /(^|\\)steamapps(\\|$)/i.test(d))
    || files.some(f => /(^|\\)steamapps\\/i.test(f.rel || ''))) {
    return { isGame: false, score: 0, signals: ['biblioteca-steam'], exe: null, sizeBytes: null, name };
  }
  const exes = files.filter(f => /\.exe$/i.test(f.name));
  const exe = pickExe(exes, name, { relaxed: relaxed || hydraFolder });
  if (!exe) return { isGame: false, score: 0, signals: ['sem-exe-valido'], exe: null, sizeBytes: null, name };
  const rootExeMatch = exes.some(f => !(f.rel || '').includes('\\')
    && exeNameMatch(normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, ''), name));
  const childLooksLikeGame = dirs.filter(d => !d.includes('\\')).some(child =>
    exes.some(f => (f.rel || '').toLowerCase().startsWith(child.toLowerCase() + '\\')
      && exeNameMatch(normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, ''),
        cleanGameFolderName(child))));
  if (childLooksLikeGame && !rootExeMatch) {
    return { isGame: false, score: 0, signals: ['contem-outros-jogos'], exe: null, sizeBytes: null, name };
  }
  if (NOT_GAME.test(cleanGameFolderName(exe.name))) {
    return { isGame: false, score: 0, signals: ['exe-de-programa'], exe: null, sizeBytes: null, name };
  }
  let score = 0;
  const exeBase = normalizeName(path.win32.basename(exe.name, '.exe')).replace(/ /g, '');
  const nameFlat = normalizeName(name).replace(/ /g, '');
  const nameMatch = exeNameMatch(exeBase, name);
  if (nameMatch) { score += 40; signals.push('exe-casa-com-nome'); }
  if (exeBase === nameFlat) { score += 10; signals.push('exe-nome-exato'); }
  const sizeBytes = files.reduce((acc, f) => acc + (Number(f.size) || 0), 0) || null;
  if (exe.size >= 20 * 1024 * 1024) { score += 15; signals.push('exe-grande'); }
  else if (exe.size >= 2 * 1024 * 1024) { score += 10; signals.push('exe-medio'); }
  else if (exe.size >= 512 * 1024) score += 5;
  if (sizeBytes >= 500 * 1024 * 1024) { score += 20; signals.push('tamanho-de-jogo'); }
  else if (sizeBytes >= 100 * 1024 * 1024) { score += 15; signals.push('tamanho-de-jogo'); }
  else if (sizeBytes >= 20 * 1024 * 1024) { score += 10; signals.push('tamanho-de-jogo'); }
  else if (sizeBytes >= 5 * 1024 * 1024) score += 5;
  const dirNames = dirs.map(d => String(d).split(/[\\/]/).pop());
  const hasUnityData = dirNames.some(d => /_data$/i.test(d));
  const hasEngine = hasUnityData
    || dirNames.some(d => /^(content|paks|engine|steam_settings|renpy)$/i.test(d))
    || files.some(f => ENGINE_FILE.test(f.name));
  if (hasEngine) { score += 25; signals.push(hasUnityData ? 'unity-data' : 'marcador-engine-ou-emulador'); }
  const dataFiles = files.filter(f => DATA_FILE.test(f.name)
    && !/^(steam_appid|readme)/i.test(f.name));
  if (dataFiles.length) { score += 15; signals.push('arquivos-de-dados'); }
  const dlls = files.filter(f => /\.dll$/i.test(f.name)).length;
  if (dlls >= 3) { score += 5; signals.push('dlls-do-jogo'); }
  if (files.length >= 30) { score += 10; signals.push('muitos-arquivos'); }
  else if (files.length >= 10) score += 5;
  // RPG Maker/Ren'Py: exe genérico (Game.exe) + estrutura conhecida.
  const rpgMaker = dirNames.some(d => /^www$/i.test(d))
    || files.some(f => /\.(rgss3a|rgss2a|rgssad)$/i.test(f.name));
  if (rpgMaker) { score += 20; signals.push('rpg-maker'); }
  const inContainer = isContainerFolderName(parentName)
    || /^(games|jogos|game|hydra)$/i.test(String(parentName || ''));
  if (inContainer) { score += 10; signals.push('pasta-de-jogos'); }
  if (hydraFolder) signals.push('hydra-downloads');
  // Relaxado = dentro da pasta de downloads do Hydra (config dele):
  // todo subdiretório com executável válido é jogo — instalador,
  // redistribuível e ajudante já morreram no pickExe/NOT_GAME acima.
  const isRelaxed = relaxed || hydraFolder;
  const threshold = isRelaxed ? 0 : (inContainer ? 45 : 55);
  const strong = isRelaxed || nameMatch || hasEngine || rpgMaker;
  // Fora de pasta de jogos, nome+tamanho não bastam (utilitário também
  // tem exe homônimo): exige dado/engine/muitos arquivos/tamanho grande.
  const corroborated = isRelaxed || inContainer || hasEngine || rpgMaker
    || dataFiles.length > 0 || files.length >= 10
    || sizeBytes >= 100 * 1024 * 1024;
  return { isGame: score >= threshold && strong && corroborated, score,
    signals, exe, sizeBytes, name, threshold };
}
function listDirSafe(fsImpl, dir) {
  try {
    const entries = fsImpl.readdirSync(dir, { withFileTypes: true });
    return Array.isArray(entries) ? entries : [];
  } catch { return []; }
}
function entryIsDir(e) {
  return e && typeof e.isDirectory === 'function' ? e.isDirectory() : false;
}
function statSize(fsImpl, p) {
  try { return Number(fsImpl.statSync(p).size) || 0; } catch { return 0; }
}
// Listagem rasa recursiva de uma pasta candidata (tetos p/ não travar
// num C: cheio): arquivos até 3 níveis abaixo, tamanhos só de exe/dados
// e dos arquivos imediatos (tamanho total é piso, não exato).
function collectFolderFiles(fsImpl, dir) {
  const files = [], dirs = [];
  let visited = 0;
  const walk = (cur, rel, depth) => {
    if (visited++ > 120 || files.length > 800) return;
    for (const e of listDirSafe(fsImpl, cur).slice(0, 500)) {
      const name = typeof e === 'string' ? e : e.name;
      if (!name) continue;
      const full = path.win32.join(cur, name);
      const relPath = rel ? `${rel}\\${name}` : name;
      if (entryIsDir(e)) {
        dirs.push(relPath);
        if (depth < 3 && !/^(saved|saves|logs?|cache|crashpad|shadercache|node_modules|\.git)$/i.test(name)) {
          walk(full, relPath, depth + 1);
        }
      } else {
        const interesting = depth === 0 || /\.(exe|dll|pak|pck|assets|dat|bin|arc|wad|big|rpf|vpk|utoc|ucas)$/i.test(name)
          || ENGINE_FILE.test(name);
        files.push({ name, path: full, rel: relPath,
          size: interesting ? statSize(fsImpl, full) : 0 });
      }
    }
  };
  walk(dir, '', 0);
  return { files, dirs };
}
// ---------- Hydra Launcher: pasta de downloads pela config (v0.4.6) ----------
// O Hydra (Electron, %APPDATA%\hydralauncher; antigo %APPDATA%\hydra)
// guarda preferências no LevelDB dele (hydra-db/*.log|*.ldb, Local
// Storage\leveldb) e/ou JSON de config. Só leitura, e SÓ extraímos
// caminhos de download (downloadsPath/downloadPath/defaultDownloadPath
// e variantes) — nada de auth/token é lido nem devolvido.
const HYDRA_DOWNLOAD_KEYS = /^(downloads?path|defaultdownloads?path|downloads?directory|defaultdownloads?directory|downloads?folder|defaultdownloads?folder|downloads?paths|downloadspaths)$/i;
function validWindowsFolderPath(p) {
  const s = String(p || '').trim().replace(/\//g, '\\').replace(/\\+$/, '');
  if (s.length < 4 || /[<>"|?*\r\n]/.test(s)) return '';
  if (/\.(exe|zip|rar|7z|iso|msi|dll|json|log)$/i.test(s)) return '';
  if (/^[a-z]:\\[^\\]/i.test(s)) return s; // C:\pasta (raiz sozinha, não)
  if (/^\\\\[^\\]+\\[^\\]+/.test(s)) return s; // UNC \\servidor\share\...
  return '';
}
function unescapeConfigString(raw) {
  const s = String(raw || '');
  try { return JSON.parse(`"${s.replace(/"/g, '\\"')}"`); }
  catch { return s.replace(/\\\\/g, '\\').replace(/\\\//g, '/'); }
}
// Extração pura e testável: JSON (objeto aninhado/array) ou texto
// legível de LevelDB/log com "chave":"valor" (barras escapadas ou não).
function extractHydraDownloadPaths(text) {
  const s = String(text || '');
  const found = []; // {p, rank}: downloadsPath vence defaultDownloadPath
  const rankOf = key => (/^default/i.test(key || '') ? 2
    : /path/i.test(key || '') ? 0 : 1);
  const add = (v, key) => {
    const p = validWindowsFolderPath(v);
    if (p && !found.some(x => x.p.toLowerCase() === p.toLowerCase())) {
      found.push({ p, rank: rankOf(key), at: found.length });
    }
  };
  // JSON puro: anda o objeto procurando as chaves (qualquer nível).
  try {
    const walkJson = node => {
      if (!node || typeof node !== 'object') return;
      for (const [k, v] of Object.entries(node)) {
        if (HYDRA_DOWNLOAD_KEYS.test(k)) {
          if (typeof v === 'string') add(v, k);
          else if (Array.isArray(v)) v.forEach(x => { if (typeof x === 'string') add(x, k); });
        }
        walkJson(v);
      }
    };
    walkJson(JSON.parse(s));
  } catch { /* texto/LevelDB: regex abaixo */ }
  // Texto: "downloadsPath":"D:\\Hydra\\Downloads" / downloadPath = '...'
  const re = /(?<![A-Za-z])["']?(downloads?path|defaultdownloads?path|downloads?directory|defaultdownloads?directory|downloads?folder|defaultdownloads?folder)["']?\s*[:=]\s*["']((?:\\.|[^"'\\])*)["']/gi;
  let m;
  while ((m = re.exec(s))) add(unescapeConfigString(m[2]), m[1]);
  // Array em texto: "downloadsPaths":["D:\\A","E:\\B"]
  const arrRe = /(?<![A-Za-z])["']?(downloads?paths)["']?\s*[:=]\s*\[([^\]]*)\]/gi;
  while ((m = arrRe.exec(s))) {
    for (const q of m[2].matchAll(/["']((?:\\.|[^"'\\])*)["']/g)) {
      add(unescapeConfigString(q[1]), m[1]);
    }
  }
  return found.sort((a, b) => a.rank - b.rank || a.at - b.at).map(x => x.p);
}
function hydraConfigDirs(env = {}) {
  const e = typeof env === 'string' ? { USERPROFILE: env } : (env || {});
  const dirs = [];
  const add = (...parts) => { if (parts.every(Boolean)) dirs.push(path.win32.join(...parts)); };
  for (const base of [e.APPDATA, e.LOCALAPPDATA]) {
    for (const name of ['hydralauncher', 'hydra', 'Hydra']) add(base, name);
  }
  if (e.USERPROFILE) {
    add(e.USERPROFILE, 'AppData', 'Roaming', 'hydralauncher');
    add(e.USERPROFILE, 'AppData', 'Roaming', 'hydra');
    add(e.USERPROFILE, 'AppData', 'Local', 'hydralauncher');
  }
  return [...new Set(dirs.map(d => d.toLowerCase()))]
    .map(lower => dirs.find(d => d.toLowerCase() === lower));
}
// Lê (só leitura, tetos de tamanho) config/preferências/LevelDB do
// Hydra e devolve só os caminhos de download achados.
function readHydraDownloadPaths(env = {}, fsImpl = fs, opts = {}) {
  const out = [];
  let budget = opts.maxTotalBytes || 32 * 1024 * 1024;
  const skipName = /(auth|token|credential|session|cookies?|password)/i;
  const visit = (dir, depth) => {
    if (depth > 2 || budget <= 0) return;
    for (const e of listDirSafe(fsImpl, dir).slice(0, 300)) {
      const name = typeof e === 'string' ? e : e.name;
      if (!name || skipName.test(name)) continue;
      const full = path.win32.join(dir, name);
      if (entryIsDir(e)) {
        if (/^(cache|code cache|gpucache|shadercache|crashpad|blob_storage|service worker|session storage)$/i.test(name)) continue;
        // Só desce onde config/preferência mora.
        if (/^(hydra-db|leveldb|local storage|config|preferences|settings)$/i.test(name)
          || depth === 0) visit(full, depth + 1);
        continue;
      }
      if (!/\.(json|log|ldb|sst)$/i.test(name)) continue;
      const size = statSize(fsImpl, full);
      if (size > 16 * 1024 * 1024 || size > budget) continue;
      budget -= Math.max(size, 1);
      let text = '';
      try { text = String(fsImpl.readFileSync(full, 'latin1')); } catch { continue; }
      if (!/downloads?(path|directory|folder)/i.test(text)) continue;
      for (const p of extractHydraDownloadPaths(text)) {
        if (!out.some(x => x.toLowerCase() === p.toLowerCase())) out.push(p);
      }
    }
  };
  for (const dir of hydraConfigDirs(env)) visit(dir, 0);
  return out;
}
// Pastas candidatas do Hydra: config dele primeiro, depois os padrões
// (%USERPROFILE%\Downloads\Hydra, <disco>:\Hydra, <disco>:\Downloads\Hydra).
// env pode ser o objeto de ambiente ou só o home (string).
function hydraCandidateFolders(env = {}, fsImpl = fs, opts = {}) {
  const e = typeof env === 'string' ? { USERPROFILE: env } : (env || {});
  const out = [];
  const add = p => {
    const s = String(p || '').replace(/\\+$/, '');
    if (s && !out.some(x => x.toLowerCase() === s.toLowerCase())) out.push(s);
  };
  if (opts.includeConfig !== false) {
    try { readHydraDownloadPaths(e, fsImpl, opts).forEach(add); } catch { /* sem config */ }
  }
  const profile = e.USERPROFILE || e.UserProfile || '';
  if (profile) {
    add(path.win32.join(profile, 'Downloads', 'Hydra'));
    add(path.win32.join(profile, 'Hydra'));
  }
  for (const d of opts.drives || ['C', 'D', 'E', 'F']) {
    add(`${d}:\\Hydra`);
    add(`${d}:\\Downloads\\Hydra`);
  }
  return out;
}
function makeScanCandidate(dir, scored, extraSignals = []) {
  const exePath = scored.exe.path
    || path.win32.join(dir, scored.exe.rel || scored.exe.name);
  const signals = [...new Set([...(scored.signals || []), ...extraSignals])];
  return {
    id: `scan:${exePath.toLowerCase()}`, source: 'scan', appid: '',
    name: scored.name, type: '', isDlc: false, parentAppid: '',
    installed: true, accountPlaytimeMinutes: null,
    installLocation: dir, executable: exePath, launchUri: '',
    cover: '', header: '', hero: '', capsule: '', logo: '', icon: '',
    coverCandidates: [], heroCandidates: [], headerCandidates: [],
    logoCandidates: [], iconCandidates: [],
    sizeBytes: scored.sizeBytes, lastPlayedUnix: null,
    signals, scanScore: scored.score,
    confidence: signals.includes('hydra-downloads') || scored.score >= 75
      ? 'high' : 'medium',
  };
}
// Varre a pasta de downloads do Hydra INTEIRA (sinais relaxados):
// todo subdiretório com executável válido entra; instalador,
// redistribuível, ajudante e programa conhecido continuam fora.
// Desce até 3 níveis (categoria\jogo, jogo\versão) sem entrar em
// jogo já aceito nem em pasta de dados.
function scanHydraFolders(opts = {}) {
  const env = opts.env || process.env;
  const fsImpl = opts.fsImpl || fs;
  const removed = opts.removed || [];
  const maxCandidates = opts.maxCandidates || 300;
  const known = new Set((opts.knownPaths || [])
    .map(p => String(p).toLowerCase().replace(/\\+$/, '')));
  const seenExe = opts.seenExe || new Set();
  const folders = opts.folders || opts.hydraFolders
    || hydraCandidateFolders(env, fsImpl, { drives: opts.drives });
  const out = [];
  let dirsVisited = 0;
  const consider = (dir, folderName, parentName) => {
    const { files, dirs } = collectFolderFiles(fsImpl, dir);
    const scored = scoreGameFolder({ folderName, files, dirs, parentName,
      relaxed: true, hydraFolder: true });
    if (!scored.isGame || !scored.exe) return false;
    const cand = makeScanCandidate(dir, scored);
    const key = cand.executable.toLowerCase();
    if (seenExe.has(key) || known.has(dir.toLowerCase().replace(/\\+$/, ''))) return true;
    if (isRemoved(cand, removed)) return true;
    seenExe.add(key);
    out.push(cand);
    return true;
  };
  const walk = (dir, depth, parentName) => {
    if (dirsVisited++ > 3000 || out.length >= maxCandidates) return;
    for (const e of listDirSafe(fsImpl, dir).slice(0, 500)) {
      if (!entryIsDir(e) || !e.name) continue;
      const name = e.name;
      const full = path.win32.join(dir, name);
      if (/^(steamapps|epic games)$/i.test(name)) continue;
      if (!isContainerFolderName(name) && consider(full, name, parentName)) continue;
      if (depth >= 3) continue;
      if (isBadFolder(name) && !isContainerFolderName(name)) continue;
      if (SKIP_DESCEND.test(name)) continue;
      walk(full, depth + 1, name);
      if (out.length >= maxCandidates) return;
    }
  };
  for (const root of folders) {
    if (!root || isExcludedScanPath(root, env) && /appdata/i.test(root)) continue;
    walk(String(root).replace(/\\+$/, ''), 1, path.win32.basename(String(root).replace(/\\+$/, '')));
  }
  return out;
}
// Varredura ampla: discos (1º nível exceto sistema, descendo 3-4
// níveis) + %USERPROFILE%\Games|Jogos + pasta de downloads do Hydra
// (config dele, sinais relaxados). Devolve candidatos no formato de
// jogo scan (sem arte/appid: main busca pelo nome e casa appid).
function scanDriveRoots(opts = {}) {
  const env = opts.env || process.env;
  const drives = opts.drives || ['C', 'D', 'E', 'F'];
  const fsImpl = opts.fsImpl || fs;
  const removed = opts.removed || [];
  const maxCandidates = opts.maxCandidates || 300;
  const known = new Set((opts.knownPaths || []).map(p => String(p).toLowerCase().replace(/\\+$/, '')));
  const out = [], seenExe = new Set();
  let dirsVisited = 0;
  const consider = (dir, folderName, parentName) => {
    // Gate rápido: sem exe na pasta nem a até 2 subpastas (layout
    // Unreal Game\Binaries\Win64\jogo.exe), nem coleta arquivos
    // (a maioria das pastas do disco morre aqui).
    const hasExeNear = (cur, depth) => {
      const entries = listDirSafe(fsImpl, cur);
      if (entries.some(e => !entryIsDir(e) && /\.exe$/i.test(e.name || ''))) return true;
      if (depth >= 2) return false;
      return entries.filter(entryIsDir).slice(0, 30)
        .some(sub => hasExeNear(path.win32.join(cur, sub.name), depth + 1));
    };
    if (!hasExeNear(dir, 0)) return false;
    const { files, dirs } = collectFolderFiles(fsImpl, dir);
    const scored = scoreGameFolder({ folderName, files, dirs, parentName });
    if (!scored.isGame || !scored.exe) return false;
    const cand = makeScanCandidate(dir, scored);
    const key = cand.executable.toLowerCase();
    if (seenExe.has(key) || known.has(dir.toLowerCase().replace(/\\+$/, ''))) return true;
    if (isRemoved(cand, removed)) return true;
    seenExe.add(key);
    out.push(cand);
    return true;
  };
  // 3-4 níveis (v0.4.6): C:\Biblioteca\Repacks\2024\Jogo e
  // C:\Downloads\Hydra\Categoria\Jogo entram; o score forte e as
  // exclusões de sistema/utilitário continuam valendo em qualquer
  // profundidade (registro de desinstalação segue fora da varredura).
  const maxDepth = opts.maxDepth || 4;
  const walk = (dir, depth, parentName) => {
    if (dirsVisited++ > (opts.maxDirs || 10000) || out.length >= maxCandidates) return;
    const folderName = path.win32.basename(dir.replace(/\\+$/, ''));
    if (depth >= 1) {
      if (isExcludedScanPath(dir, env) && !/\\(games|jogos)\\/i.test(dir)) return;
      if (isSystemFolderName(folderName)) return;
      if (!isContainerFolderName(folderName)) {
        if (consider(dir, folderName, parentName)) return; // jogo: não desce
        if (isBadFolder(folderName) || SKIP_DESCEND.test(folderName)) return;
      }
    }
    if (depth >= maxDepth) return;
    for (const e of listDirSafe(fsImpl, dir).slice(0, 500)) {
      if (!entryIsDir(e)) continue;
      const name = e.name;
      if (depth === 0 && isSystemFolderName(name)) continue;
      walk(path.win32.join(dir, name), depth + 1, folderName);
      if (out.length >= maxCandidates) return;
    }
  };
  // Pasta de downloads do Hydra primeiro (config dele + padrões),
  // sinais relaxados; a varredura dos discos dedupe pelo exe.
  if (opts.includeHydraFolders !== false) {
    out.push(...scanHydraFolders({ env, fsImpl, removed, drives,
      folders: opts.hydraFolders, knownPaths: opts.knownPaths,
      maxCandidates, seenExe }));
  }
  for (const d of drives) walk(`${d}:\\`, 0, '');
  const profile = env.USERPROFILE || '';
  if (profile) {
    for (const name of ['Games', 'Jogos']) {
      const root = path.win32.join(profile, name);
      for (const e of listDirSafe(fsImpl, root).slice(0, 500)) {
        if (entryIsDir(e)) consider(path.win32.join(root, e.name), e.name, name);
      }
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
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
      `nf:${normalizeName(g.name).replace(/ /g, '')}`,
      /^\d+$/.test(String(g.appid || '')) ? `appid:${g.appid}` : '',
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
    // Aceita pasta conhecida OU candidato da varredura ampla com sinais
    // fortes registrados (scanDriveRoots) fora de pasta de sistema.
    // Sem sinais e fora de pasta conhecida = aleatório antigo: fora.
    // Pasta de downloads do Hydra pode ficar em Downloads do perfil
    // (caminho excluído p/ varredura genérica): o sinal específico
    // dela vale mesmo assim. AppData continua fora.
    const hydraScan = Array.isArray(g.signals)
      && g.signals.includes('hydra-downloads')
      && !/\\appdata\\/i.test(String(g.installLocation || ''));
    const strongScan = hydraScan
      || (Array.isArray(g.signals) && g.signals.length > 0
        && (g.confidence === 'high' || g.confidence === 'medium')
        && !isExcludedScanPath(g.installLocation, opts.env || {}));
    if (!isUnderKnownGameFolder(g.installLocation, roots) && !strongScan) continue;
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
      for (const f of ['cover', 'header', 'hero', 'capsule', 'logo', 'icon',
        'coverCandidates', 'heroCandidates', 'headerCandidates',
        'logoCandidates', 'iconCandidates']) {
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
  cleanGameFolderName, searchNameVariants,
  isGameDirPath, registryCandidates, pickExe, isBadFolder, pickSteamSearchMatch,
  knownGameFolderRoots, isKnownGameFolderRoot, isUnderKnownGameFolder,
  gameFolderCandidate, replaceScanGames,
  isSystemFolderName, isContainerFolderName, isExcludedScanPath,
  scoreGameFolder, scanDriveRoots, collectFolderFiles,
  removedKey, isRemoved, dedupeGames,
  extractHydraDownloadPaths, hydraConfigDirs, readHydraDownloadPaths,
  hydraCandidateFolders, scanHydraFolders,
};
