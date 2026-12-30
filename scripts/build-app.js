// Gera build-app/ (gitignored): a mesma árvore de src/, mas minificada,
// pronta para o electron-packager e para virar o app.asar da atualização leve.
//
// Por quê: o atualizador baixa um único updates/app.asar.b64 e o envio ao
// repositório tem limite de ~128 KB por arquivo (meta: b64 < ~124 KB, ou
// seja asar < ~93 KB). O fonte legível continua em src/ no repositório;
// só o pacote leva a versão minificada.
//
// Ferramenta: esbuild (devDependency, binário próprio, instala rápido).
// - src/main.js e src/preload.js viram bundle (resolve os require('./lib/…'),
//   tree-shaking remove o que o app não usa; electron e módulos do Node
//   ficam externos). A estrutura de pastas é a mesma, então __dirname,
//   preload e renderer continuam nos mesmos caminhos relativos.
// - JS do renderer: se a página carrega um único script local (sem script
//   inline), ele vira bundle IIFE — isso renomeia também os nomes de topo
//   (~2,8 KB a menos no app.js) sem mudar o comportamento, pois nada fora
//   da página acessa esses globais (o preload expõe window.launcher etc.).
//   Se uma página carregar vários scripts, volta para minificação arquivo
//   a arquivo (transform), que preserva os globais compartilhados.
// - JS fora do renderer que não entrou em nenhum bundle (ex.: worker futuro
//   carregado por caminho) também é minificado arquivo a arquivo, no mesmo
//   caminho — nada some do pacote silenciosamente.
// - CSS via esbuild; HTML com minificação conservadora própria (comentários
//   fora, espaços colapsados, <style>/<script> inline minificados; conteúdo
//   de <pre>/<textarea> é preservado intacto).
// - package.json vai enxuto (nome/versão/main/productName/author/licença +
//   devDependencies.electron p/ o packager inferir a versão do Electron);
//   scripts/build/devDeps do repo não precisam viajar no asar.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'src');
const outDir = path.join(root, 'build-app');
// Electron 35 = Node 22 / Chromium 134. Se o Electron subir de versão,
// ajuste aqui (só afeta quais sintaxes o esbuild pode manter).
const NODE_TARGET = 'node22';
const WEB_TARGET = 'chrome134';

const rows = []; // { file, before, after, how }
function record(file, before, after, how) {
  rows.push({ file, before, after, how });
}
function writeOut(rel, content) {
  const dest = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
  return Buffer.byteLength(content);
}
function walk(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full));
  }
  return out.sort();
}

function minifyJs(code) {
  return esbuild.transformSync(code, {
    loader: 'js', minify: true, charset: 'utf8', target: WEB_TARGET,
    legalComments: 'none',
  }).code.trimEnd();
}
function minifyCss(code) {
  return esbuild.transformSync(code, {
    loader: 'css', minify: true, charset: 'utf8', target: WEB_TARGET,
    legalComments: 'none',
  }).code.trimEnd();
}

// HTML: conservador de propósito. Protege pre/textarea/style/script com
// placeholders, tira comentários, colapsa espaços e junta tags vizinhas.
function minifyHtml(html) {
  const stash = [];
  const protect = (re, fn) => {
    html = html.replace(re, (m, ...g) => {
      stash.push(fn(m, g));
      return `\u0000${stash.length - 1}\u0000`;
    });
  };
  protect(/<pre[\s\S]*?<\/pre>/gi, m => m);
  protect(/<textarea[\s\S]*?<\/textarea>/gi, m => m);
  protect(/<style([^>]*)>([\s\S]*?)<\/style>/gi,
    (m, g) => `<style${g[0]}>${minifyCss(g[1])}</style>`);
  protect(/<script([^>]*)>([\s\S]*?)<\/script>/gi, (m, g) => {
    // Script externo (src=) ou vazio: só colapsa o miolo, sem inventar.
    if (/\bsrc\s*=/.test(g[0]) || !g[1].trim()) return `<script${g[0]}></script>`;
    return `<script${g[0]}>${minifyJs(g[1])}</script>`;
  });
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/\s+/g, ' ');
  html = html.replace(/> </g, '><').trim();
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[Number(i)]);
}

async function bundleEntry(rel) {
  const result = await esbuild.build({
    entryPoints: [path.join(srcDir, rel)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: NODE_TARGET,
    minify: true,
    charset: 'utf8',
    legalComments: 'none',
    // 'original-fs' é módulo interno do Electron (não existe no npm);
    // precisa ficar externo para o require funcionar no app empacotado.
    external: ['electron', 'original-fs'],
    metafile: true,
    write: false,
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text.trimEnd();
  const inputs = Object.keys(result.metafile.inputs)
    .map(p => path.relative(srcDir, path.resolve(root, p)));
  const before = inputs.reduce(
    (sum, p) => sum + fs.statSync(path.join(srcDir, p)).size, 0);
  const after = writeOut(path.join('src', rel), code);
  record(`src/${rel} (+${inputs.length - 1} lib)`, before, after, 'bundle');
  return new Set(inputs);
}

// Decide quais JS do renderer podem virar bundle IIFE: só os que são o
// único script (local, sem inline junto) da página que os carrega.
function rendererBundleCandidates(files) {
  const candidates = new Map(); // rel do js -> formato ('iife' | 'esm')
  const blocked = new Set();
  for (const rel of files.filter(f => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(srcDir, rel), 'utf8');
    const tags = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
    const local = [];
    let hasInline = false;
    for (const [, attrs, body] of tags) {
      const src = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1];
      if (!src) { if (body.trim()) hasInline = true; continue; }
      if (/^(https?:|data:|\/\/)/i.test(src)) continue;
      const jsRel = path.normalize(path.join(path.dirname(rel), src));
      const isModule = /\btype\s*=\s*["']module["']/i.test(attrs);
      local.push({ jsRel, isModule });
    }
    for (const { jsRel, isModule } of local) {
      if (isModule) candidates.set(jsRel, 'esm');
      else if (local.length === 1 && !hasInline && !blocked.has(jsRel)) {
        candidates.set(jsRel, 'iife');
      } else {
        candidates.delete(jsRel);
        blocked.add(jsRel);
      }
    }
  }
  return candidates;
}

async function bundleRenderer(rel, format) {
  const result = await esbuild.build({
    entryPoints: [path.join(srcDir, rel)],
    bundle: true,
    platform: 'browser',
    format,
    target: WEB_TARGET,
    minify: true,
    charset: 'utf8',
    legalComments: 'none',
    write: false,
    logLevel: 'silent',
  });
  return result.outputFiles[0].text.trimEnd();
}

async function main() {
  // Limpa só a pasta gerada (nunca src/).
  if (path.basename(outDir) !== 'build-app') throw new Error('outDir inesperado');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const bundled = new Set();
  for (const entry of ['main.js', 'preload.js']) {
    if (!fs.existsSync(path.join(srcDir, entry))) {
      throw new Error(`src/${entry} não encontrado`);
    }
    for (const p of await bundleEntry(entry)) bundled.add(p);
  }

  const allFiles = walk(srcDir);
  const rendererBundles = rendererBundleCandidates(allFiles);
  const orphans = [];
  for (const rel of allFiles) {
    if (bundled.has(rel)) continue; // já foi para dentro de um bundle
    const full = path.join(srcDir, rel);
    const ext = path.extname(rel).toLowerCase();
    const raw = fs.readFileSync(full);
    let content, how;
    if (rendererBundles.has(rel)) {
      content = await bundleRenderer(rel, rendererBundles.get(rel));
      how = `bundle ${rendererBundles.get(rel)}`;
    } else if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      content = minifyJs(raw.toString('utf8')); how = 'js min';
      if (!rel.startsWith(`renderer${path.sep}`)) orphans.push(rel);
    } else if (ext === '.css') {
      content = minifyCss(raw.toString('utf8')); how = 'css min';
    } else if (ext === '.html' || ext === '.htm') {
      content = minifyHtml(raw.toString('utf8')); how = 'html min';
    } else if (ext === '.json') {
      content = JSON.stringify(JSON.parse(raw.toString('utf8'))); how = 'json min';
    } else {
      content = raw; how = 'cópia';
    }
    const after = writeOut(path.join('src', rel), content);
    record(`src/${rel}`, raw.length, after, how);
  }

  // package.json enxuto, com a versão lida da raiz.
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const slim = {
    name: pkg.name,
    version: pkg.version,
    main: pkg.main,
    productName: pkg.productName,
    author: pkg.author,
    license: pkg.license,
    devDependencies: { electron: pkg.devDependencies?.electron },
  };
  const slimJson = JSON.stringify(slim);
  record('package.json', fs.statSync(path.join(root, 'package.json')).size,
    writeOut('package.json', slimJson), 'enxuto');

  const notices = path.join(root, 'THIRD-PARTY-NOTICES.md');
  if (fs.existsSync(notices)) {
    const raw = fs.readFileSync(notices);
    record('THIRD-PARTY-NOTICES.md', raw.length,
      writeOut('THIRD-PARTY-NOTICES.md', raw), 'cópia');
  }

  const totalBefore = rows.reduce((s, r) => s + r.before, 0);
  const totalAfter = rows.reduce((s, r) => s + r.after, 0);
  const fmt = n => n.toLocaleString('pt-BR');
  console.log(`build-app/ gerado (versão ${pkg.version}):`);
  for (const r of rows) {
    console.log(`  ${r.file.padEnd(38)} ${fmt(r.before).padStart(8)} -> ${fmt(r.after).padStart(8)}  (${r.how})`);
  }
  console.log(`  ${'TOTAL conteúdo'.padEnd(38)} ${fmt(totalBefore).padStart(8)} -> ${fmt(totalAfter).padStart(8)}`);
  // Estimativa: b64 = 4/3 do asar; o asar soma um cabeçalho JSON com a
  // lista de arquivos e hashes de integridade (~280 bytes/arquivo medidos
  // com @electron/asar nesta árvore: 68.571 de conteúdo -> 70.903 de asar).
  const estAsar = totalAfter + 512 + 280 * rows.length;
  const estB64 = Math.ceil(estAsar / 3) * 4;
  console.log(`  b64 estimado do app.asar: ~${fmt(estB64)} bytes (meta < ~124.000; meça o asar real p/ confirmar)`);
  if (orphans.length) {
    console.log('  AVISO: JS fora de qualquer bundle (vai minificado arquivo a arquivo;');
    console.log('  se for código morto ou só de teste, ele está ocupando o asar à toa):');
    for (const rel of orphans) console.log(`    src/${rel}`);
  }
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
