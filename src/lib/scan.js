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
  // ferramentas dev/áudio/vídeo (v0.4.7: "audio-studio-mcp" entrou na
  // biblioteca). Fronteiras de palavra: "Game Dev Tycoon" (dev sem
  // studio/tools), "Botanicula" (bot colado) e "Observer"/"Serverless"
  // (server colado) são jogos e NÃO caem aqui.
  '\\bmcp\\b', '\\bcli\\b', '\\bserver\\b', '\\bbot\\b',
  '(audio|video|code|dev|music|photo|streaming|recording|mixing|mastering)\\s+studio\\b',
  'fl studio', 'ableton', 'voicemeeter',
  '\\b(dev|developer)\\s+tools?\\b',
  '(code|text|audio|video|photo|image)\\s+editor\\b',
  'yt[-\\s]?dlp', 'imagemagick', 'powershell',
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
// Nome de ferramenta/programa (não jogo), tolerando hífen/underscore e
// CamelCase: "audio-studio-mcp", "audio_studio_mcp.exe" e
// "AudioStudioMcp" casam. Exceções: jogos cujo nome limpo colidiria
// com padrão de programa ("SteamWorld Dig" limpa p/ "Steam World Dig"
// e cairia em \bsteam\b; "Game Dev Tycoon", "Botanicula",
// "Wallpaper Engine" idem) nunca são ferramenta por este caminho.
const NOT_GAME_EXCEPTIONS = /^(steamworld|wallpaperengine|gamedevtycoon|botanicula|moonsweepers|cultofthelamb|houseflipper|driversanfrancisco|assassinscreedunity)/;
function isNotGameName(name) {
  const raw = String(name || '').trim().replace(/\.exe$/i, '');
  if (!raw) return false;
  const spaced = raw.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const cleaned = cleanGameFolderName(spaced);
  const flat = normalizeName(cleaned).replace(/ /g, '');
  if (NOT_GAME_EXCEPTIONS.test(flat)) return false;
  return NOT_GAME.test(raw) || NOT_GAME.test(spaced) || NOT_GAME.test(cleaned);
}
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
  if (base === target) return true;
  // Contenção só com 3+ caracteres: pasta "e"/"a" casaria com qualquer
  // exe que tivesse a letra no nome (cadeia a\b\c\...\Jogo virava "e").
  if (Math.min(base.length, target.length) >= 3
    && (target.includes(base) || base.includes(target))) return true;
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
      // Exe na raiz da pasta do jogo vence exe enterrado em subpasta.
      // Caminho só de pastas estruturais (Binaries\Win64, game\bin\x64,
      // build\windows\x64...) é o layout normal de Unreal/Unity: sem
      // penalidade. Subpasta com nome próprio penaliza (provável outro
      // programa/jogo dentro da pasta).
      const rel = String(f.rel || '');
      const relDirs = rel.split('\\').slice(0, -1).filter(Boolean);
      if (relDirs.length && !relDirs.every(d => isGenericFolderName(d)
        || /^(content|paks)$/i.test(d))) score -= 15;
      return { ...f, score, nameMatch };
    })
    .filter(f => !(isNotGameName(f.name)
        && normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, '') !== target)
      && !HARD_BAD_EXE.test(f.name)
      && !(SOFT_BAD_EXE.test(f.name) && normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, '') !== target)
      // Relaxado (pasta de downloads do Hydra): exe pequeno/genérico
      // vale; instalador/redistribuível/ajudante continua fora acima.
      && !(!opts.relaxed && typeof f.size === 'number' && f.size < 512 * 1024 && !f.nameMatch))
    .sort((a, b) => b.score - a.score);
  return scored.length ? scored[0] : null;
}
function isBadFolder(name) {
  const n = String(name || '').trim();
  return isNotGameName(n)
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
const CONTAINER_FOLDER = /^(games|jogos|game|jogo|hydra|downloads?|baixados|repacks?|steam|epic games|gog games|xboxgames|biblioteca|library|instalados|installed|categorias?|categories|cole[cç][aã]o|collection|acervo|arquivos|meus jogos|my games)$/i;
function isContainerFolderName(name) {
  const n = String(name || '').trim();
  return CONTAINER_FOLDER.test(n) || /\b(games|jogos|hydra)\b/i.test(n);
}
// Subpasta estrutural do jogo (exe mora dentro dela): o nome do jogo
// é o da pasta pai ("Jogo\Binaries\Win64\jogo.exe", "Jogo\v1.2\...").
const GENERIC_FOLDER = /^(bin|win64|win32|binaries|game|build|release|windows|x64|x86|play|arquivos|files|main|app|client|retail|shipping|final|v?\d+(\.\d+|x)*|vers[aã]o(\s*\d+.*)?|version(\s*\d+.*)?)$/i;
function isGenericFolderName(name) {
  return GENERIC_FOLDER.test(String(name || '').trim());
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
  // Pasta genérica (bin/Win64/Binaries/v1.x/game/build/release/
  // windows/x64): nome do jogo vem da pasta pai, quando ela é um
  // nome de verdade (não contêiner/sistema/ferramenta/raiz de disco).
  const parent = String(parentName || '').trim();
  const parentUsable = parent.length > 1 && !/^[a-z]:\\?$/i.test(parent)
    && !isGenericFolderName(parent) && !isContainerFolderName(parent)
    && !isSystemFolderName(parent) && !isBadFolder(parent);
  const effectiveFolderName = isGenericFolderName(folderName) && parentUsable
    ? parent : folderName;
  const rescuedGeneric = effectiveFolderName !== folderName;
  const name = cleanGameFolderName(effectiveFolderName);
  const signals = [];
  if (!name || isNotGameName(effectiveFolderName)
    // Pasta genérica sem pai utilizável não é jogo ("bin" solto dentro
    // de Games): o nome do jogo viria de onde?
    || (isGenericFolderName(folderName) && !parentUsable)
    || (!rescuedGeneric && (isBadFolder(folderName)
      || isContainerFolderName(folderName) || isSystemFolderName(folderName)))) {
    return { isGame: false, score: 0, signals: ['pasta-excluida'], exe: null,
      sizeBytes: null, name, childGameDirs: [] };
  }
  // Biblioteca de loja dentro (steamapps) ou subpastas que são jogos:
  // isto é contêiner, não jogo — descer, não aceitar aqui.
  if (dirs.some(d => /(^|\\)steamapps(\\|$)/i.test(d))
    || files.some(f => /(^|\\)steamapps\\/i.test(f.rel || ''))) {
    return { isGame: false, score: 0, signals: ['biblioteca-steam'], exe: null,
      sizeBytes: null, name, childGameDirs: [] };
  }
  const exes = files.filter(f => /\.exe$/i.test(f.name));
  const exe = pickExe(exes, name, { relaxed: relaxed || hydraFolder });
  if (!exe) return { isGame: false, score: 0, signals: ['sem-exe-valido'], exe: null,
    sizeBytes: null, name, childGameDirs: [] };
  const rootExeMatch = exes.some(f => !(f.rel || '').includes('\\')
    && exeNameMatch(normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, ''), name));
  // Subpastas que parecem jogos próprios (exe homônimo lá dentro).
  // Sem exe próprio casando, isto é pasta-mãe de vários jogos: descer.
  // Com exe próprio, é jogo E contém outros: o chamador aceita este e
  // ainda desce nas childGameDirs (vários jogos na mesma pasta-mãe).
  const childGameDirs = dirs.filter(d => !d.includes('\\')
    && !isGenericFolderName(d) && !isBadFolder(d)
    && normalizeName(cleanGameFolderName(d)) !== normalizeName(name)
    && exes.some(f => (f.rel || '').toLowerCase().startsWith(d.toLowerCase() + '\\')
      && exeNameMatch(normalizeName(path.win32.basename(f.name, '.exe')).replace(/ /g, ''),
        cleanGameFolderName(d))));
  if (childGameDirs.length && !rootExeMatch) {
    return { isGame: false, score: 0, signals: ['contem-outros-jogos'], exe: null,
      sizeBytes: null, name, childGameDirs };
  }
  // Cadeia de categorias (Biblioteca\Repacks\2024\Jogo\jogo.exe): o
  // exe escolhido mora fundo e casa com uma subpasta, não com esta —
  // esta pasta é mãe/categoria, não o jogo. Sem isto, a varredura
  // funda aceitava "Biblioteca" como jogo e nunca descia até o Jogo.
  const exeRelDirs = String(exe.rel || '').split('\\').slice(0, -1).filter(Boolean);
  const exeBaseEarly = normalizeName(path.win32.basename(exe.name, '.exe')).replace(/ /g, '');
  if (exeRelDirs.length && !exeNameMatch(exeBaseEarly, name)) {
    const ownerIdx = exeRelDirs.findIndex(seg => !isGenericFolderName(seg)
      && !/_data$/i.test(seg)
      && exeNameMatch(exeBaseEarly, cleanGameFolderName(seg)));
    if (ownerIdx >= 0) {
      return { isGame: false, score: 0, signals: ['contem-outros-jogos'],
        exe: null, sizeBytes: null, name,
        childGameDirs: [exeRelDirs[0]] };
    }
  }
  if (isNotGameName(exe.name)) {
    return { isGame: false, score: 0, signals: ['exe-de-programa'], exe: null,
      sizeBytes: null, name, childGameDirs };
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
  // Relaxado = dentro da pasta de downloads do Hydra (config dele) ou
  // pasta escolhida pelo usuário: a régua de score cai, mas exe solto
  // SEM sinal de jogo não entra nem aí (v0.4.7: ferramenta baixada
  // junto virava "jogo"). Exige corroboração: marcador de engine/
  // emulador, arquivos de dados, RPG Maker, ou exe casando com o nome
  // + porte condizente (total >= 5MB, >= 10 arquivos ou exe >= 2MB).
  // Indie pequeno com start.exe + dados.dat e Unity/Unreal seguem
  // entrando pelos dados/engine/nome+tamanho.
  const isRelaxed = relaxed || hydraFolder;
  const relaxedCorroborated = hasEngine || rpgMaker || dataFiles.length > 0
    || (nameMatch && (sizeBytes >= 5 * 1024 * 1024 || files.length >= 10
      || exe.size >= 2 * 1024 * 1024));
  const threshold = isRelaxed ? 0 : (inContainer ? 45 : 55);
  const strong = isRelaxed ? relaxedCorroborated
    : (nameMatch || hasEngine || rpgMaker);
  // Fora de pasta de jogos, nome+tamanho não bastam (utilitário também
  // tem exe homônimo): exige dado/engine/muitos arquivos/tamanho grande.
  // Dentro de contêiner (Games/Hydra/Jogos) nome+porte corrobora, mas
  // exe solto miúdo sozinho não — senão a varredura de disco readmitia
  // o que a pasta do Hydra relaxada acabou de recusar.
  const corroborated = isRelaxed ? relaxedCorroborated
    : (hasEngine || rpgMaker || dataFiles.length > 0 || files.length >= 10
      || sizeBytes >= 100 * 1024 * 1024
      || (inContainer && nameMatch && (sizeBytes >= 5 * 1024 * 1024
        || exe.size >= 2 * 1024 * 1024)));
  return { isGame: score >= threshold && strong && corroborated, score,
    signals, exe, sizeBytes, name, threshold, childGameDirs };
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
// Link simbólico/junction: Dirent.isDirectory() é false p/ link, e
// seguir link é como a varredura entra em loop (junction p/ a pasta
// pai) ou varre o disco inteiro por uma porta dos fundos. Nunca
// descemos em link; a raiz escolhida pelo usuário é varrida mesmo
// sendo junction (quem chamou apontou para ela de propósito).
function entryIsSymlink(e) {
  return Boolean(e && typeof e.isSymbolicLink === 'function' && e.isSymbolicLink());
}
function statSize(fsImpl, p) {
  try { return Number(fsImpl.statSync(p).size) || 0; } catch { return 0; }
}
// Listagem recursiva de uma pasta candidata (tetos p/ não travar num
// C: cheio): arquivos até 6 níveis abaixo por padrão (layout fundo
// tipo Jogo\Binaries\Win64\..., Jogo\game\bin\x64\jogo.exe ou
// Jogo\build\windows\x64\bin\jogo.exe), tamanhos só de exe/dados e
// dos arquivos imediatos (tamanho total é piso). Arquivos da pasta
// vêm antes de descer e subpastas estruturais (bin/Win64/game...)
// vêm primeiro: se o teto cortar, corta o fundo irrelevante, não o
// exe. Link/junction nunca é seguido. opts: { maxDepth, maxDirs,
// maxFiles, deadline (ms epoch), now, stats (objeto p/ acumular) }.
function collectFolderFiles(fsImpl, dir, opts = {}) {
  const files = [], dirs = [];
  const maxDepth = opts.maxDepth ?? 6;
  const maxDirs = opts.maxDirs ?? 400;
  const maxFiles = opts.maxFiles ?? 2000;
  const now = opts.now || Date.now;
  const stats = opts.stats || null;
  let visited = 0, truncated = false;
  const walk = (cur, rel, depth) => {
    if (visited >= maxDirs || files.length >= maxFiles) { truncated = true; return; }
    if (opts.deadline && now() >= opts.deadline) { truncated = true; return; }
    visited += 1;
    if (stats) stats.dirsVisited = (stats.dirsVisited || 0) + 1;
    const entries = listDirSafe(fsImpl, cur);
    if (entries.length > 1000) truncated = true;
    const subdirs = [];
    for (const e of entries.slice(0, 1000)) {
      const name = typeof e === 'string' ? e : e.name;
      if (!name) continue;
      if (entryIsSymlink(e)) {
        if (stats) stats.symlinksSkipped = (stats.symlinksSkipped || 0) + 1;
        continue;
      }
      const full = path.win32.join(cur, name);
      const relPath = rel ? `${rel}\\${name}` : name;
      if (entryIsDir(e)) {
        dirs.push(relPath);
        subdirs.push({ name, full, relPath });
      } else {
        if (files.length >= maxFiles) { truncated = true; continue; }
        if (stats) stats.filesSeen = (stats.filesSeen || 0) + 1;
        const interesting = depth === 0 || /\.(exe|dll|pak|pck|assets|dat|bin|arc|wad|big|rpf|vpk|utoc|ucas)$/i.test(name)
          || ENGINE_FILE.test(name);
        files.push({ name, path: full, rel: relPath,
          size: interesting ? statSize(fsImpl, full) : 0 });
      }
    }
    subdirs.sort((a, b) => (Number(isGenericFolderName(b.name))
      - Number(isGenericFolderName(a.name)))
      || a.name.localeCompare(b.name, 'pt-BR'));
    for (const sub of subdirs) {
      if (depth < maxDepth
        && !/^(saved|saves|logs?|cache|crashpad|shadercache|node_modules|\.git)$/i.test(sub.name)) {
        walk(sub.full, sub.relPath, depth + 1);
      }
    }
  };
  walk(dir, '', 0);
  return { files, dirs, truncated };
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
// Percorre (só leitura, tetos de tamanho/arquivos) config/
// preferências/LevelDB do Hydra e entrega o texto legível de cada
// arquivo candidato. Arquivo com nome de auth/token nem é aberto.
function visitHydraConfigFiles(env = {}, fsImpl = fs, opts = {}, onText) {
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
      onText(text, full);
    }
  };
  for (const dir of opts.dirs || hydraConfigDirs(env)) visit(dir, 0);
}
// Lê a config do Hydra e devolve só os caminhos de download achados.
function readHydraDownloadPaths(env = {}, fsImpl = fs, opts = {}) {
  const out = [];
  visitHydraConfigFiles(env, fsImpl, opts, text => {
    if (!/downloads?(path|directory|folder)/i.test(text)) return;
    for (const p of extractHydraDownloadPaths(text)) {
      if (!out.some(x => x.toLowerCase() === p.toLowerCase())) out.push(p);
    }
  });
  return out;
}
// ---------- Hydra Launcher: registros da biblioteca (v0.4.7) ----------
// Além da pasta de downloads, o Hydra guarda no LevelDB dele um
// registro por jogo (title, objectId, shop, executablePath,
// installPath/downloadPath). É a fonte mais direta p/ os jogos que a
// varredura de pastas não achava. Só leitura, só campos de jogo:
// registro de auth/token é pulado inteiro e nenhum token é devolvido.
const HYDRA_AUTH_KEY = /(auth|token|credential|password)/i;
function validWindowsExePath(p) {
  const s = String(p || '').trim().replace(/\//g, '\\');
  if (s.length < 7 || /[<>"|?*\r\n]/.test(s) || !/\.exe$/i.test(s)) return '';
  if (/^[a-z]:\\[^\\].*\.exe$/i.test(s)) return s;
  if (/^\\\\[^\\]+\\[^\\]+\\.*\.exe$/i.test(s)) return s; // UNC
  return '';
}
function matchingBraceEnd(text, start, limit) {
  let depth = 0, inStr = false, esc = false;
  const end = Math.min(text.length, limit);
  for (let i = start; i < end; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}
function extractFieldFromSegment(segment, aliases) {
  for (const alias of aliases) {
    const re = new RegExp(`["']?${alias}["']?\\s*[:=]\\s*`
      + `(?:"((?:\\\\.|[^"\\\\])*)"|'((?:\\\\.|[^'\\\\])*)'|([A-Za-z0-9_.-]+))`, 'i');
    const m = segment.match(re);
    if (m) return unescapeConfigString(m[1] ?? m[2] ?? m[3] ?? '');
  }
  return '';
}
function hydraRecordFromObject(obj, exe) {
  const keys = Object.keys(obj);
  if (keys.some(k => HYDRA_AUTH_KEY.test(k) || /^session$/i.test(k))) return false;
  let installPath = obj.installPath || obj.installedPath
    || obj.downloadPath || obj.downloadDirectory || '';
  if (!installPath) {
    for (const v of Object.values(obj)) {
      if (v && typeof v === 'object' && !Array.isArray(v)
        && !Object.keys(v).some(k => HYDRA_AUTH_KEY.test(k))) {
        installPath = v.installPath || v.installedPath || v.downloadPath || '';
        if (installPath) break;
      }
    }
  }
  return {
    title: String(obj.title || obj.name || ''),
    objectId: String(obj.objectId ?? obj.object_id ?? obj.appid ?? obj.appId ?? ''),
    shop: String(obj.shop || obj.store || ''),
    executablePath: exe,
    installPath: validWindowsFolderPath(installPath),
  };
}
// Extração pura e testável: texto legível de LevelDB/log/JSON ->
// [{title, objectId, shop, executablePath, installPath}] só de objetos
// com executablePath de Windows válido terminando em .exe. Dedupe por
// executablePath (minúsculo), completando campos vazios do repetido.
function extractHydraLibraryGames(text) {
  const s = String(text || '');
  if (!/executable_?path|exepath/i.test(s)) return [];
  const out = [], byExe = new Map();
  const re = /["']?(?:executablePath|executable_path|exePath)["']?\s*[:=]\s*["']((?:\\.|[^"'\\])*)["']/gi;
  let m;
  while ((m = re.exec(s))) {
    const exe = validWindowsExePath(unescapeConfigString(m[1]));
    if (!exe) continue;
    // Objeto que contém este executablePath: menor { ... } em volta.
    let start = -1, end = -1, pos = m.index;
    const floor = Math.max(0, m.index - 20000);
    while (pos > floor) {
      const cand = s.lastIndexOf('{', pos - 1);
      if (cand < floor) break;
      const candEnd = matchingBraceEnd(s, cand, cand + 40000);
      if (candEnd > m.index) { start = cand; end = candEnd; break; }
      pos = cand;
    }
    const segment = start >= 0 ? s.slice(start, end + 1)
      : s.slice(Math.max(0, m.index - 2000), Math.min(s.length, m.index + 2000));
    let record = null;
    if (start >= 0) {
      try {
        const obj = JSON.parse(segment);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          record = hydraRecordFromObject(obj, exe);
        }
      } catch { /* texto solto: extração por campo abaixo */ }
    }
    if (record === null) {
      if (/["']?(auth|accesstoken|refreshtoken|token|credential|password)["']?\s*[:=]/i.test(segment)) continue;
      record = {
        title: extractFieldFromSegment(segment, ['title', 'name']),
        objectId: extractFieldFromSegment(segment, ['objectId', 'object_id', 'appid', 'appId']),
        shop: extractFieldFromSegment(segment, ['shop', 'store']),
        executablePath: exe,
        installPath: validWindowsFolderPath(extractFieldFromSegment(segment,
          ['installPath', 'installedPath', 'downloadPath', 'downloadDirectory'])),
      };
    }
    if (!record) continue; // objeto de auth: fora, sem vazar nada
    // Chave do LevelDB antes do objeto ("!games!steam:1145360 {...}")
    // completa shop/objectId quando o objeto não traz.
    if (start > 0 && (!record.objectId || !record.shop)) {
      const prefix = s.slice(Math.max(0, start - 160), start);
      const km = prefix.match(/(steam|epic|gog)[:!](\d+)["']?\s*:?\s*$/i);
      if (km) {
        if (!record.shop) record.shop = km[1];
        if (!record.objectId) record.objectId = km[2];
      }
    }
    record.title = String(record.title || '').trim();
    record.objectId = String(record.objectId || '').trim();
    record.shop = String(record.shop || '').trim().toLowerCase();
    // Ferramenta registrada no Hydra não vira jogo ("audio-studio-mcp").
    if (isNotGameName(record.title)
      || isNotGameName(path.win32.basename(exe))) continue;
    const key = exe.toLowerCase();
    const prev = byExe.get(key);
    if (prev) {
      for (const f of ['title', 'objectId', 'shop', 'installPath']) {
        if (!prev[f] && record[f]) prev[f] = record[f];
      }
      continue;
    }
    byExe.set(key, record);
    out.push(record);
  }
  return out;
}
function folderDisplayName(dir) {
  const segs = String(dir || '').split(/[\\/]+/).filter(Boolean);
  for (let i = segs.length - 1; i >= 0; i--) {
    if (!/^[a-z]:$/i.test(segs[i]) && !isGenericFolderName(segs[i])) {
      return cleanGameFolderName(segs[i]);
    }
  }
  return '';
}
// Candidatos da biblioteca do Hydra no mesmo formato da varredura de
// pastas (makeScanCandidate). Só entra exe que existe, que não é
// ferramenta nem ajudante, e que o usuário não removeu.
function scanHydraLibrary(env = {}, fsImpl = fs, opts = {}) {
  if (env && typeof env === 'object'
    && (env.fsImpl || env.removed || env.seenExe || env.maxCandidates)) {
    opts = env; env = opts.env || process.env; fsImpl = opts.fsImpl || fs;
  }
  const removed = opts.removed || [];
  const maxCandidates = opts.maxCandidates || 300;
  const seenExe = opts.seenExe || new Set();
  const known = new Set((opts.knownPaths || [])
    .map(p => String(p).toLowerCase().replace(/\\+$/, '')));
  const records = [];
  visitHydraConfigFiles(env, fsImpl, opts, text => {
    if (!/executable_?path|exepath/i.test(text)) return;
    records.push(...extractHydraLibraryGames(text));
  });
  const out = [];
  for (const record of records) {
    if (out.length >= maxCandidates) break;
    const exe = record.executablePath;
    const key = exe.toLowerCase();
    if (seenExe.has(key)) continue;
    const exeName = path.win32.basename(exe);
    const installLocation = record.installPath || path.win32.dirname(exe);
    const name = cleanGameFolderName(record.title)
      || folderDisplayName(record.installPath || path.win32.dirname(exe));
    if (!name || isNotGameName(name) || isNotGameName(exeName)
      || isBadExe(exeName) || /\\appdata\\/i.test(exe)) continue;
    if (fsImpl && typeof fsImpl.existsSync === 'function') {
      let exists = false;
      try { exists = Boolean(fsImpl.existsSync(exe)); } catch { exists = false; }
      if (!exists) continue;
    }
    const signals = ['hydra-library'];
    if (exeNameMatch(normalizeName(path.win32.basename(exeName, '.exe')).replace(/ /g, ''), name)) {
      signals.push('exe-casa-com-nome');
    }
    const cand = {
      id: `scan:${key}`, source: 'scan',
      appid: record.shop === 'steam' && /^\d+$/.test(record.objectId)
        ? String(record.objectId) : '',
      name, type: '', isDlc: false, parentAppid: '',
      installed: true, accountPlaytimeMinutes: null,
      installLocation, executable: exe, launchUri: '',
      cover: '', header: '', hero: '', capsule: '', logo: '', icon: '',
      coverCandidates: [], heroCandidates: [], headerCandidates: [],
      logoCandidates: [], iconCandidates: [],
      sizeBytes: null, lastPlayedUnix: null,
      signals, scanScore: 100, confidence: 'high',
    };
    if (known.has(installLocation.toLowerCase().replace(/\\+$/, ''))
      || isRemoved(cand, removed)) {
      seenExe.add(key); // não ressuscita pela varredura de pastas
      continue;
    }
    seenExe.add(key);
    out.push(cand);
  }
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
    confidence: signals.includes('hydra-downloads')
      || signals.includes('pasta-do-usuario')
      || signals.includes('pasta-de-jogos')
      || signals.includes('hydra-library') || scored.score >= 75
      ? 'high' : 'medium',
  };
}
// ---------- Varredura funda (v0.4.8) ----------
// Feedback do Erik: "adicionar pasta não varre tudo em busca dos
// executáveis". A varredura antiga descia só 3 níveis na pasta do
// usuário/Hydra e 4 nos discos, e só considerava filhos diretos:
// jogo em Categoria\Subcategoria\Jogo, vários jogos dentro da mesma
// pasta-mãe e exe enterrado em bin/Binaries/Win64/game ficavam de
// fora. O núcleo abaixo varre a árvore inteira até maxDepth (8 por
// padrão) com tetos de tempo/pastas/arquivos, progresso p/ o main
// mostrar, sem seguir link/junction (sem loop) e sem travar em pasta
// gigante. As exclusões de sempre continuam: ferramenta/utilitário/
// instalador/redistribuível fora (audio-studio-mcp não volta), sem
// registro de desinstalação, Program Files/Desktop/Downloads fora da
// varredura AUTOMÁTICA (pasta que o usuário escolheu pode ser
// qualquer uma), remoção lembrada respeitada, dedupe por exe.
// Subpastas onde nunca procurar outro jogo (dados/cache do jogo ou
// do sistema). Downloads/Desktop/Documents NÃO estão aqui: dentro de
// uma pasta escolhida pelo usuário elas são só contêineres.
const HARD_SKIP_DESCEND = /^(appdata|steamapps|epic games|system32|syswow64|windowsapps|modifiablewindowsapps|common files|programdata|\$recycle\.bin|system volume information|node_modules|\.git|cache|code cache|gpucache|shadercache|crashpad|saved|saves|logs?|temp|tmp|redist|_commonredist|directx|dotnet)$/i;
function createScanBudget(opts = {}) {
  const now = opts.now || Date.now;
  const startedAt = now();
  const maxMs = opts.maxMs === undefined ? 60000 : opts.maxMs;
  return {
    now, startedAt,
    deadline: maxMs && maxMs > 0 ? startedAt + maxMs : null,
    maxDirs: opts.maxDirs ?? 20000,
    maxFiles: opts.maxFiles ?? 300000,
    maxCandidates: opts.maxCandidates ?? 300,
    dirsVisited: 0, filesSeen: 0, symlinksSkipped: 0,
    truncated: false, truncateReason: '',
    expired() {
      if (this.truncated) return true;
      if (this.deadline && now() >= this.deadline) {
        this.truncated = true; this.truncateReason = 'tempo'; return true;
      }
      if (this.dirsVisited >= this.maxDirs) {
        this.truncated = true; this.truncateReason = 'pastas'; return true;
      }
      if (this.filesSeen >= this.maxFiles) {
        this.truncated = true; this.truncateReason = 'arquivos'; return true;
      }
      return false;
    },
    stats(found) {
      return { dirsVisited: this.dirsVisited, filesSeen: this.filesSeen,
        symlinksSkipped: this.symlinksSkipped, found,
        truncated: this.truncated, truncateReason: this.truncateReason,
        elapsedMs: Math.max(0, now() - startedAt) };
    },
  };
}
// Núcleo compartilhado: varre `roots` fundo. mode 'relaxed' = pasta
// do usuário/Hydra/perfil Games (corroboração leve); 'strict' =
// varredura automática de disco (score forte + exclusões de sistema).
// Devolve { games, stats }; scanHydraFolders/scanUserFolders/
// scanDriveRoots devolvem o array com .stats anexado (compatível com
// o main atual, que só usa o array).
function scanFolderTree(opts = {}) {
  const env = opts.env || process.env;
  const fsImpl = opts.fsImpl || fs;
  const removed = opts.removed || [];
  const relaxed = opts.mode !== 'strict';
  const signalName = opts.signalName || (relaxed ? 'pasta-do-usuario' : '');
  const maxDepth = opts.maxDepth ?? 8;
  const budget = opts.budget || createScanBudget(opts);
  const known = new Set((opts.knownPaths || [])
    .map(p => String(p).toLowerCase().replace(/\\+$/, '')));
  const seenExe = opts.seenExe || new Set();
  const out = opts.out || [];
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const progressEvery = Math.max(1, Number(opts.progressEvery || 200));
  let sinceProgress = 0;
  const report = (phase, dir) => {
    if (!onProgress) return;
    try {
      onProgress({ phase, dir: dir || '', root: opts.currentRoot || '',
        dirsVisited: budget.dirsVisited, filesSeen: budget.filesSeen,
        found: out.length, truncated: budget.truncated,
        elapsedMs: Math.max(0, budget.now() - budget.startedAt) });
    } catch { /* progresso é enfeite: nunca derruba a varredura */ }
  };
  const consider = (dir, folderName, parentName) => {
    const collectStats = { dirsVisited: 0, filesSeen: 0, symlinksSkipped: 0 };
    const { files, dirs } = collectFolderFiles(fsImpl, dir, {
      maxDepth: opts.collectDepth ?? 6, deadline: budget.deadline,
      now: budget.now, stats: collectStats,
    });
    budget.dirsVisited += collectStats.dirsVisited;
    budget.filesSeen += collectStats.filesSeen;
    budget.symlinksSkipped += collectStats.symlinksSkipped;
    const scored = scoreGameFolder({ folderName, files, dirs, parentName,
      relaxed, hydraFolder: relaxed && signalName === 'hydra-downloads' });
    if (!scored.isGame || !scored.exe) return scored;
    if (signalName !== 'hydra-downloads') {
      scored.signals = (scored.signals || []).filter(s => s !== 'hydra-downloads');
    }
    const cand = makeScanCandidate(dir, scored,
      [...(signalName ? [signalName] : []), ...(opts.extraSignals || [])]);
    const key = cand.executable.toLowerCase();
    if (!seenExe.has(key)
      && !known.has(dir.toLowerCase().replace(/\\+$/, ''))
      && !isRemoved(cand, removed)
      && out.length < budget.maxCandidates) {
      seenExe.add(key);
      out.push(cand);
      report('found', dir);
    } else if (isRemoved(cand, removed) || known.has(dir.toLowerCase().replace(/\\+$/, ''))) {
      seenExe.add(key); // removido/conhecido não ressuscita por outra rota
    }
    return scored;
  };
  // Gate barato a partir da listagem imediata: vale coletar/scorear
  // esta pasta? (exe aqui, pasta estrutural, marcador de engine/dados)
  const worthy = entries => {
    // Pasta com uma única subpasta (Jogo\arquivos-do-jogo\jogo.exe):
    // considera a mãe pelo nome dela, a coleta acha o exe fundo.
    const subCount = entries.filter(e => entryIsDir(e) && !entryIsSymlink(e)).length;
    if (subCount === 1) return true;
    return entries.some(e => {
    const name = typeof e === 'string' ? e : e.name;
    if (!name || entryIsSymlink(e)) return false;
    if (entryIsDir(e)) {
      return isGenericFolderName(name) || /_data$/i.test(name)
        || /^(content|paks|engine|data|assets|lib|plugins|steam_settings|renpy|www)$/i.test(name);
    }
    return /\.exe$/i.test(name) || ENGINE_FILE.test(name) || DATA_FILE.test(name);
    });
  };
  const childSkip = name => {
    if (/^(steamapps|epic games)$/i.test(name)) return true;
    if (HARD_SKIP_DESCEND.test(name)) return true;
    if (SKIP_DESCEND.test(name) && !isGenericFolderName(name)) return true;
    // Ferramenta conhecida não vira jogo nem contém jogo nosso.
    if (isNotGameName(name) && !isContainerFolderName(name)) return true;
    if (!relaxed) {
      if (isSystemFolderName(name)) return true;
      if (isBadFolder(name) && !isContainerFolderName(name)
        && !isGenericFolderName(name)) return true;
    }
    return false;
  };
  const walk = (dir, depth, parentName, isRoot) => {
    if (budget.expired() || out.length >= budget.maxCandidates) return;
    budget.dirsVisited += 1;
    if (++sinceProgress >= progressEvery) { sinceProgress = 0; report('scan', dir); }
    const folderName = path.win32.basename(dir.replace(/\\+$/, ''));
    const entries = listDirSafe(fsImpl, dir);
    budget.filesSeen += entries.filter(e => !entryIsDir(e)).length;
    const subdirs = [];
    for (const e of entries.slice(0, 1000)) {
      const name = typeof e === 'string' ? e : e.name;
      if (!name || !entryIsDir(e)) {
        if (name && entryIsSymlink(e)) budget.symlinksSkipped += 1;
        continue;
      }
      subdirs.push(name);
    }
    // Contêiner/categoria primeiro: com teto de tempo, o orçamento vai
    // para onde jogo mora, não para a primeira pasta alfabética.
    subdirs.sort((a, b) => (Number(isContainerFolderName(b))
      - Number(isContainerFolderName(a)))
      || a.localeCompare(b, 'pt-BR'));
    let accepted = false, childGameDirs = [];
    const mayConsider = depth >= 1 || isRoot;
    if (mayConsider && !isContainerFolderName(folderName)
      && !(isRoot && opts.considerRoot === false)
      && worthy(entries)) {
      if (!relaxed && isExcludedScanPath(dir, env)
        && !/\\(games|jogos)\\/i.test(dir)) {
        // fora do automático: não considera, mas ainda desce se for
        // contêiner de jogos conhecido (tratado no loop abaixo)
      } else {
        const scored = consider(dir, folderName, parentName);
        accepted = Boolean(scored && scored.isGame);
        childGameDirs = (scored && scored.childGameDirs) || [];
      }
    }
    if (depth >= maxDepth) return;
    for (const name of subdirs) {
      if (budget.expired() || out.length >= budget.maxCandidates) return;
      // Jogo aceito: não desce nos dados dele — exceto subpastas que
      // são jogos próprios (vários jogos na mesma pasta-mãe).
      if (accepted && !childGameDirs.includes(name)) continue;
      if (childSkip(name)) continue;
      if (!relaxed && depth === 0 && isSystemFolderName(name)) continue;
      walk(path.win32.join(dir, name), depth + 1, folderName, false);
    }
  };
  const roots = (opts.roots || opts.folders || []).filter(Boolean);
  for (const root of roots) {
    if (budget.expired() || out.length >= budget.maxCandidates) break;
    const rootDir = String(root).replace(/\\+$/, '') || String(root);
    // Raiz automática em AppData não é fonte; raiz que o usuário
    // escolheu (relaxed) pode ser qualquer pasta, inclusive essa.
    if (!relaxed && /\\appdata(\\|$)/i.test(rootDir)) continue;
    opts.currentRoot = rootDir;
    report('root', rootDir);
    const isDriveRoot = /^[a-z]:$/i.test(rootDir);
    walk(isDriveRoot ? `${rootDir}\\` : rootDir, 0,
      path.win32.basename(path.win32.dirname(rootDir)), true);
  }
  report('done', '');
  return { games: out, stats: budget.stats(out.length) };
}
// Pasta de downloads do Hydra INTEIRA (sinais relaxados), fundo:
// categoria\subcategoria\jogo, vários jogos na mesma pasta-mãe e exe
// em bin/Binaries/Win64/game entram; instalador, redistribuível,
// ajudante e programa conhecido continuam fora.
function scanHydraFolders(opts = {}) {
  const env = opts.env || process.env;
  const fsImpl = opts.fsImpl || fs;
  const folders = opts.folders || opts.hydraFolders
    || hydraCandidateFolders(env, fsImpl, { drives: opts.drives });
  const { games, stats } = scanFolderTree({ ...opts, env, fsImpl,
    roots: folders, mode: 'relaxed',
    signalName: opts.signalName || 'hydra-downloads',
    considerRoot: opts.considerRoot ?? false });
  games.stats = stats;
  return games;
}
// Pastas escolhidas pelo usuário: varredura funda relaxada (com
// corroboração), qualquer pasta vale (Downloads/Desktop/Program
// Files inclusive — foi ele que escolheu), sinal próprio p/ o rescan
// aceitar. A pasta pode ser o próprio jogo ou conter vários.
function scanUserFolders(opts = {}) {
  const folders = opts.folders || opts.extraFolders || opts.userFolders || [];
  const { games, stats } = scanFolderTree({ ...opts,
    roots: [...folders], mode: 'relaxed',
    signalName: 'pasta-do-usuario', considerRoot: true });
  games.stats = stats;
  return games;
}
// Varredura ampla: biblioteca do Hydra (registros) + pasta de
// downloads dele + pastas do usuário + discos (1º nível exceto
// sistema, fundo até maxDepth=8 com score forte) + %USERPROFILE%\
// Games|Jogos fundo. Um orçamento só (tempo/pastas/arquivos) p/
// tudo, gasto primeiro nas fontes mais certeiras; stats.truncated
// avisa o main se cortou (não apagar o que já tinha sem avisar).
// Devolve candidatos scan (sem arte/appid: main busca pelo nome).
function scanDriveRoots(opts = {}) {
  const env = opts.env || process.env;
  const drives = opts.drives || ['C', 'D', 'E', 'F'];
  const fsImpl = opts.fsImpl || fs;
  const removed = opts.removed || [];
  const budget = createScanBudget({ maxMs: 120000, maxDirs: 60000, ...opts });
  const out = [], seenExe = new Set();
  const shared = { env, fsImpl, removed, knownPaths: opts.knownPaths,
    seenExe, out, budget, onProgress: opts.onProgress,
    progressEvery: opts.progressEvery, now: opts.now };
  if (opts.includeHydraLibrary !== false) {
    out.push(...scanHydraLibrary(env, fsImpl, { removed,
      knownPaths: opts.knownPaths, maxCandidates: budget.maxCandidates,
      seenExe, dirs: opts.hydraLibraryDirs }));
  }
  if (opts.includeHydraFolders !== false) {
    scanFolderTree({ ...shared, mode: 'relaxed',
      signalName: 'hydra-downloads', considerRoot: false,
      roots: opts.hydraFolders
        || hydraCandidateFolders(env, fsImpl, { drives }) });
  }
  if (Array.isArray(opts.extraFolders) && opts.extraFolders.length) {
    scanFolderTree({ ...shared, mode: 'relaxed',
      signalName: 'pasta-do-usuario', considerRoot: true,
      roots: opts.extraFolders });
  }
  const profile = env.USERPROFILE || '';
  if (profile) {
    scanFolderTree({ ...shared, mode: 'relaxed',
      signalName: 'pasta-de-jogos', considerRoot: false,
      roots: ['Games', 'Jogos'].map(n => path.win32.join(profile, n)) });
  }
  scanFolderTree({ ...shared, mode: 'strict', signalName: '',
    considerRoot: false, maxDepth: opts.maxDepth ?? 8,
    roots: drives.map(d => `${d}:`) });
  const games = out.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  games.stats = budget.stats(games.length);
  return games;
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
// Mescla listas por prioridade (ordem das listas: instalado da loja
// > manual > scan > conta), sem duplicar. Chaves estáveis primeiro
// (accountKey, appid Steam, namespace+catalogItemId/appName Epic),
// depois nome normalizado, pasta e exe. v0.4.8: nome provisório não
// casa por nome (só pela chave estável), DLC e jogo base de mesmo
// nome não se apagam, remoção lembrada nunca esconde jogo de
// loja/conta, e o duplicado descartado COMPLETA o que ficou (appid,
// namespace, arte, horas, nome real) em vez de sumir com a informação
// — era assim que a cópia scan sem appid e a cópia da conta com nome
// provisório viravam dois jogos na grade.
function dedupeKeys(g) {
  const dlc = g.isDlc ? '1' : '0';
  const keys = [
    g.accountKey ? `ak:${String(g.accountKey).toLowerCase()}` : '',
    g.id ? `id:${String(g.id).toLowerCase()}` : '',
    /^\d+$/.test(String(g.appid || '')) ? `appid:${g.appid}` : '',
    g.namespace && g.catalogItemId
      ? `epiccat:${String(g.namespace).toLowerCase()}:${g.catalogItemId}` : '',
    g.catalogItemId ? `epiccatid:${g.catalogItemId}` : '',
    (g.source === 'epic' || /^epic:/.test(String(g.id || ''))) && g.appid
      ? `epicapp:${String(g.appid).toLowerCase()}` : '',
    g.installLocation ? `p:${String(g.installLocation).toLowerCase().replace(/\\+$/, '')}` : '',
    g.executable ? `e:${String(g.executable).toLowerCase()}` : '',
  ];
  if (!g.namePending) {
    keys.push(`n:${normalizeName(g.name)}:${dlc}`,
      `nf:${normalizeName(g.name).replace(/ /g, '')}:${dlc}`);
  }
  return keys.filter(Boolean);
}
function mergeDuplicateGame(kept, dup) {
  const out = { ...kept };
  if (out.namePending && dup.name && !dup.namePending) {
    out.name = dup.name; out.namePending = false;
  }
  for (const f of ['appid', 'namespace', 'catalogItemId', 'accountKey',
    'parentAppid', 'parentCatalogItemId', 'launchUri']) {
    if (!out[f] && dup[f]) out[f] = dup[f];
  }
  if (!out.type && dup.type) {
    out.type = dup.type; out.isDlc = Boolean(dup.isDlc); out.typePending = false;
  }
  if (out.accountPlaytimeMinutes == null && dup.accountPlaytimeMinutes != null) {
    out.accountPlaytimeMinutes = dup.accountPlaytimeMinutes;
  }
  if (!out.lastPlayedUnix && dup.lastPlayedUnix) out.lastPlayedUnix = dup.lastPlayedUnix;
  for (const f of ['cover', 'header', 'hero', 'capsule', 'logo', 'icon',
    'coverCandidates', 'heroCandidates', 'headerCandidates',
    'logoCandidates', 'iconCandidates']) {
    if ((!out[f] || (Array.isArray(out[f]) && !out[f].length)) && dup[f]) out[f] = dup[f];
  }
  return out;
}
function stableIdentity(g) {
  if (g.accountKey) return String(g.accountKey).toLowerCase();
  if (/^\d+$/.test(String(g.appid || ''))) return `steam:${g.appid}`;
  if (g.namespace && g.catalogItemId) {
    return `epic:${String(g.namespace).toLowerCase()}:${g.catalogItemId}`;
  }
  if (/^(steam|epic):/.test(String(g.id || ''))) return String(g.id).toLowerCase();
  return '';
}
function dedupeGames(lists, removed = []) {
  const seen = new Map(), out = [];
  for (const list of lists) for (const g of list || []) {
    if (!g || !g.name) continue;
    // Remoção lembrada vale p/ scan/manual; loja/conta nunca some.
    if ((g.source === 'scan' || g.source === 'manual' || !g.source)
      && isRemoved(g, removed)) continue;
    const keys = dedupeKeys(g);
    let existingIdx = keys.map(k => seen.get(k)).find(i => i !== undefined);
    if (existingIdx !== undefined) {
      // Mesmo nome, identidades estáveis DIFERENTES (DOOM 1993 x DOOM
      // 2016, remake x original): são jogos distintos, nome não funde.
      // Pasta/exe iguais continuam fundindo (é a mesma instalação).
      const a = stableIdentity(out[existingIdx]), b = stableIdentity(g);
      const sameInstall = keys.some(k => (k.startsWith('p:') || k.startsWith('e:'))
        && seen.get(k) === existingIdx);
      if (a && b && a !== b && !sameInstall) existingIdx = undefined;
    }
    if (existingIdx !== undefined) {
      out[existingIdx] = mergeDuplicateGame(out[existingIdx], g);
      // Registra também as chaves novas do duplicado (ex.: appid que
      // a cópia scan não tinha) p/ a próxima cópia casar também.
      keys.forEach(k => { if (!seen.has(k)) seen.set(k, existingIdx); });
      continue;
    }
    const idx = out.length;
    keys.forEach(k => { if (!seen.has(k)) seen.set(k, idx); });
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
    // Ferramenta não é jogo em nenhuma fonte: o rescan remove o
    // "audio-studio-mcp" já salvo, venha ele em `next` ou só em
    // `previous` (previous nunca é reaproveitado como candidato).
    if (isNotGameName(g.name)) continue;
    if (g.executable && isNotGameName(path.win32.basename(g.executable))) continue;
    // Aceita pasta conhecida OU candidato da varredura ampla com sinais
    // fortes registrados (scanDriveRoots) fora de pasta de sistema.
    // Sem sinais e fora de pasta conhecida = aleatório antigo: fora.
    // Pasta de downloads do Hydra / pasta do usuário pode ficar em
    // Downloads do perfil (caminho excluído p/ varredura genérica): o
    // sinal específico vale mesmo assim. Registro da biblioteca do
    // Hydra pode apontar p/ qualquer disco; AppData continua fora
    // (exe dentro de AppData não entra; installLocation em AppData
    // com exe fora não bloqueia o registro da biblioteca).
    const sig = Array.isArray(g.signals) ? g.signals : [];
    const exeInAppData = /\\appdata\\/i.test(String(g.executable || ''));
    const locInAppData = /\\appdata\\/i.test(String(g.installLocation || ''));
    // Pasta que o usuário escolheu explicitamente pode ser qualquer
    // uma, inclusive dentro de AppData/Downloads/Program Files; as
    // outras fontes continuam fora de AppData. Ferramenta/ajudante
    // continua fora em qualquer fonte (checagens acima/abaixo).
    const userChosen = sig.includes('pasta-do-usuario');
    if (exeInAppData && !userChosen) continue;
    const trustedScan = userChosen
      || (sig.includes('hydra-downloads') && !locInAppData && !exeInAppData);
    const libraryScan = sig.includes('hydra-library') && !exeInAppData;
    const strongScan = trustedScan || libraryScan
      || (sig.length > 0
        && (g.confidence === 'high' || g.confidence === 'medium')
        && !isExcludedScanPath(g.installLocation, opts.env || {}));
    if (!isUnderKnownGameFolder(g.installLocation, roots) && !strongScan) continue;
    const locBase = path.win32.basename(String(g.installLocation || '').replace(/\\+$/, ''));
    if (isBadFolder(locBase) && !isGenericFolderName(locBase)) continue;
    if (g.executable && isBadExe(path.win32.basename(g.executable))) continue;
    const key = (g.executable || g.installLocation || g.id || g.name).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const prev = prevByKey.get(g.id)
      || (g.executable ? prevByKey.get(`e:${g.executable.toLowerCase()}`) : null);
    const merged = { ...g };
    // Nome exibido limpo: candidato scan com nome grudado que limpa
    // diferente ("MoonSweepers" -> "Moon Sweepers") é renomeado.
    // Nome com espaço e jogo de loja não são mexidos.
    if ((g.source === 'scan' || !g.source) && !/\s/.test(String(g.name))) {
      const cleaned = cleanGameFolderName(g.name);
      if (cleaned && cleaned !== g.name) merged.name = cleaned;
    }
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
  normalizeName, NOT_GAME, isNotGameName, isBadExe, parseRegUninstall, cleanDisplayName,
  cleanGameFolderName, searchNameVariants,
  isGameDirPath, registryCandidates, pickExe, isBadFolder, pickSteamSearchMatch,
  knownGameFolderRoots, isKnownGameFolderRoot, isUnderKnownGameFolder,
  gameFolderCandidate, replaceScanGames,
  isSystemFolderName, isContainerFolderName, isExcludedScanPath,
  isGenericFolderName,
  scoreGameFolder, scanDriveRoots, collectFolderFiles,
  scanFolderTree, createScanBudget, entryIsSymlink,
  removedKey, isRemoved, dedupeGames, dedupeKeys, mergeDuplicateGame,
  extractHydraDownloadPaths, hydraConfigDirs, readHydraDownloadPaths,
  hydraCandidateFolders, scanHydraFolders,
  extractHydraLibraryGames, scanHydraLibrary, scanUserFolders,
};
