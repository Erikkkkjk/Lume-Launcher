// Gera build/icon.ico e build-icon.ico a partir de build/icon.ico.b64
// (texto versionado; a arte-fonte fica em build/icon.svg).
// Motivo: arquivos binários não são enviados ao repositório por aqui;
// o ícone viaja como base64 e é reconstruído no build (local ou GitHub Actions).
// build/icon.ico é o do electron-builder/instalador e build-icon.ico o do
// electron-packager: os dois precisam ser o mesmo arquivo.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const b64Path = path.join(root, 'build', 'icon.ico.b64');
const icoPath = path.join(root, 'build', 'icon.ico');
const packagerIcoPath = path.join(root, 'build-icon.ico');

const base64 = fs.readFileSync(b64Path, 'utf8').replace(/\s+/g, '');
const buffer = Buffer.from(base64, 'base64');
// Assinatura de um arquivo .ico: 00 00 01 00
if (buffer.length < 4 || buffer[0] !== 0x00 || buffer[1] !== 0x00 || buffer[2] !== 0x01 || buffer[3] !== 0x00) {
  console.error('build/icon.ico.b64 não decodificou para um .ico válido.');
  process.exit(1);
}
fs.mkdirSync(path.dirname(icoPath), { recursive: true });
fs.writeFileSync(icoPath, buffer);
fs.writeFileSync(packagerIcoPath, buffer);
console.log(`Ícone gerado: build/icon.ico e build-icon.ico (${buffer.length} bytes)`);
