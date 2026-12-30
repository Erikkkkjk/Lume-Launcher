// Garante vendor/presentmon/PresentMon.exe (Intel PresentMon 2.6.1, MIT).
// O binário não é versionado no repositório (só texto vai para o GitHub),
// então no build ele é baixado da release oficial e conferido por SHA-256.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VERSION = '2.6.1';
const URL = `https://github.com/GameTechDev/PresentMon/releases/download/v${VERSION}/PresentMon-${VERSION}-x64.exe`;
const EXPECTED_SHA256 = '809c339627136cb618b1c702a330045614d90bed42a9a4c74f0d817d8142845a';
const dest = path.join(__dirname, '..', 'vendor', 'presentmon', 'PresentMon.exe');

const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex');

async function main() {
  if (fs.existsSync(dest) && sha256(fs.readFileSync(dest)) === EXPECTED_SHA256) {
    console.log('PresentMon já presente e com SHA-256 conferido.');
    return;
  }
  console.log(`Baixando PresentMon ${VERSION} de ${URL} …`);
  const res = await fetch(URL, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download do PresentMon falhou: HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const hash = sha256(buffer);
  if (hash !== EXPECTED_SHA256) {
    throw new Error(`SHA-256 do PresentMon não confere (esperado ${EXPECTED_SHA256}, veio ${hash}). Nada foi salvo.`);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buffer);
  console.log(`PresentMon salvo em vendor/presentmon/PresentMon.exe (${buffer.length} bytes, SHA-256 OK).`);
}

main().catch(err => { console.error(err.message); process.exit(1); });
