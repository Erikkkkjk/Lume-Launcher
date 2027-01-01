// Gera o Lume-Launcher-Setup.exe (instalador NSIS) a partir da pasta
// portátil em dist/ (a mesma do ZIP), compilando build/installer.nsi
// com o makensis.
//
// Por que não o NSIS do electron-builder: fora do Windows ele usa wine
// para executar o stub que gera o desinstalador, e o ambiente de build
// (Linux) não tem wine. O script próprio produz o mesmo resultado:
// instalação por usuário sem administrador, atalhos, entrada em
// "Aplicativos instalados" com desinstalador e abertura ao terminar.
// A configuração do electron-builder continua no package.json como
// alternativa para quem buildar no Windows.
//
// makensis é procurado nesta ordem: $MAKENSIS, PATH, cache do
// electron-builder (.cache/electron-builder/nsis-*/.../linux/makensis,
// baixado por um `electron-builder --win nsis` anterior).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const payloadDir = path.join(root, 'dist', 'Lume Launcher-win32-x64');
const outFile = path.join(root, 'Lume-Launcher-Setup.exe');

if (!fs.existsSync(path.join(payloadDir, 'Lume Launcher.exe'))) {
  console.error('Pasta portátil não encontrada em dist/. Rode `npm run package:win` antes.');
  process.exit(1);
}

function findMakensis() {
  if (process.env.MAKENSIS) return process.env.MAKENSIS;
  for (const base of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]) {
    if (!base) continue;
    const candidate = path.join(base, 'NSIS', 'makensis.exe');
    if (fs.existsSync(candidate)) return candidate;
  }
  const cacheBase = path.join(root, '.cache', 'electron-builder');
  try {
    for (const entry of fs.readdirSync(cacheBase)) {
      if (!entry.startsWith('nsis-')) continue;
      const dir = path.join(cacheBase, entry);
      for (const sub of fs.readdirSync(dir)) {
        for (const [folder, exe] of [['linux', 'makensis'], ['Bin', 'makensis.exe']]) {
          const candidate = path.join(dir, sub, folder, exe);
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    }
  } catch {}
  return 'makensis'; // PATH
}

const makensis = findMakensis();
console.log(`Compilando instalador v${pkg.version} com ${makensis} …`);
// NSISDIR: o makensis do cache do electron-builder guarda Stubs/Include/
// Contrib um nível acima do binário linux/; sem isso ele procura em
// /usr e falha ("reading stub /usr/Stubs/...").
const nsisParent = path.dirname(makensis);
const nsisDir = makensis.includes(path.sep)
  ? (path.basename(nsisParent).toLowerCase() === 'bin' ? path.dirname(nsisParent)
    : path.basename(nsisParent).toLowerCase() === 'nsis' ? nsisParent
      : path.resolve(nsisParent, '..'))
  : null;
const result = spawnSync(makensis, [
  `-DPAYLOAD_DIR=${payloadDir}`,
  `-DOUT_FILE=${outFile}`,
  `-DAPP_VERSION=${pkg.version}`,
  'installer.nsi',
], { cwd: path.join(root, 'build'), stdio: 'inherit',
     env: { ...process.env, ...(nsisDir ? { NSISDIR: nsisDir } : {}) } });
if (result.error || result.status !== 0) {
  console.error('makensis falhou. Instale o NSIS (makensis no PATH) ou defina MAKENSIS=/caminho/do/makensis.');
  process.exit(1);
}
const size = fs.statSync(outFile).size;
console.log(`Instalador gerado: ${outFile} (${size.toLocaleString('pt-BR')} bytes)`);
