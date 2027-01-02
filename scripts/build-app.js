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
//   Detalhe que importa: o fonte é CommonJS (os testes fazem require) e
//   o esbuild NÃO faz tree-shaking de CJS — cada lib viajaria inteira,
//   incluindo exports que só os testes usam (~4 KB de gzip). Por isso o
//   plugin abaixo reescreve, só dentro do bundle, os require relativos
//   de topo e o module.exports final de cada lib para import/export ESM,
//   que o esbuild poda de verdade. require de electron/Node/original-fs
//   continua require (saída CJS), e o fonte em src/ não muda.
// - JS do renderer: se a página carrega um único script local (sem script
//   inline), ele vira bundle IIFE — isso renomeia também os nomes de topo
//   (~2,8 KB a menos no app.js) sem mudar o comportamento, pois nada fora
//   da página acessa esses globais (o preload expõe window.launcher etc.).
//   Se uma página carregar vários scripts, volta para minificação arquivo
//   a arquivo (transform), que preserva os globais compartilhados.
// - JS fora do renderer que não entrou em nenhum bundle (ex.: worker futuro
//   carregado por caminho) também é minificado arquivo a arquivo, no mesmo
//   caminho — nada some do pacote silenciosamente. Exceção: src/lib/*.js
//   que nenhum entry importa fica FORA do pacote (lib só existe p/ ser
//   importada; é o caso do catálogo adiado p/ v0.5.1) — com aviso alto
//   na saída, nunca em silêncio.
// - CSS via esbuild; HTML com minificação conservadora própria (comentários
//   fora, espaços colapsados, <style>/<script> inline minificados; conteúdo
//   de <pre>/<textarea> é preservado intacto).
// - package.json vai enxuto (nome/versão/main/productName/author/licença +
//   devDependencies.electron p/ o packager inferir a versão do Electron);
//   scripts/build/devDeps do repo não precisam viajar no asar.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'src');
const outDir = path.join(root, 'build-app');
// Electron 35 = Node 22 / Chromium 134. Se o Electron subir de versão,
// ajuste aqui (só afeta quais sintaxes o esbuild pode manter).
const NODE_TARGET = 'node22';
const WEB_TARGET = 'chrome134';

const rows = []; // { file, before, after, how }
const contents = []; // p/ estimar o gzip do payload
function record(file, before, after, how) {
  rows.push({ file, before, after, how });
}
function writeOut(rel, content) {
  const dest = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
  contents.push({ rel: rel.split(path.sep).join('/'),
    buf: Buffer.isBuffer(content) ? content : Buffer.from(content) });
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
    legalComments: 'none', drop: ['console', 'debugger'],
  }).code.trimEnd();
}
function minifyCss(code) {
  // Trava v0.5.4: chave sobrando no CSS faz o Chromium descartar a
  // regra seguinte inteira em silêncio (foi o bug da página do jogo
  // sem margem/rolagem na v0.5.3) e o esbuild não acusa. Falha aqui.
  const clean = code.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''");
  if (clean.split('{').length !== clean.split('}').length) {
    throw new Error('styles.css com chaves desbalanceadas');
  }
  const css = esbuild.transformSync(code, {
    loader: 'css', minify: true, charset: 'utf8', target: WEB_TARGET,
    legalComments: 'none',
  }).code.trimEnd();
  // rgba(r,g,b,a) -> #rrggbbaa: mesmo visual (alfa arredondado p/ byte),
  // ~600 bytes a menos no CSS minificado.
  const hex = n => Math.round(n).toString(16).padStart(2, '0');
  return css.replace(/rgba\((\d+),(\d+),(\d+),([\d.]+)\)/g,
    (m, r, g, b, a) => `#${hex(+r)}${hex(+g)}${hex(+b)}${hex(parseFloat(a) * 255)}`);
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
  // Atributo de token único sem aspas (válido em HTML; script/style
  // estão protegidos nos placeholders neste ponto).
  html = html.replace(/(\s[\w-]+)="([^\s"'=<>`]+)"/g, '$1=$2');
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[Number(i)]);
}

// Reescrita CJS -> ESM só p/ o bundle (ver cabeçalho). Só casa com os
// padrões que o fonte usa de verdade, sempre no topo do arquivo:
//   const { a, b } = require('./lib/x');  -> import { a, b } from './lib/x.js';
//   const A = require('./lib/x');         -> import * as A from './lib/x.js';
//   module.exports = { a, b: c }; (fim)   -> export { a, c as b };
// Se um dia um require relativo aparecer fora desse padrão (dentro de
// função, por exemplo), ele NÃO é reescrito e o esbuild volta a incluir
// o módulo CJS inteiro — funciona, só fica maior; a estimativa acusa.
const cjsToEsm = {
  name: 'cjs-to-esm',
  setup(build) {
    build.onLoad({ filter: /\.js$/ }, args => {
      if (!args.path.startsWith(srcDir + path.sep)) return null;
      let code = fs.readFileSync(args.path, 'utf8');
      code = code.replace(
        /^const\s*\{([^}]*)\}\s*=\s*require\('(\.[^']+)'\);/gm,
        (m, names, p) => {
          // Alias CJS "a: b" vira "a as b" no import ESM.
          const esm = names.split(',').map(s => s.trim()).filter(Boolean)
            .map(s => s.replace(/^([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)$/, '$1 as $2'))
            .join(', ');
          return `import { ${esm} } from '${p}.js';`;
        });
      code = code.replace(
        /^const\s+([A-Za-z_$][\w$]*)\s*=\s*require\('(\.[^']+)'\);/gm,
        (m, name, p) => `import * as ${name} from '${p}.js';`);
      code = code.replace(/module\.exports\s*=\s*\{([\s\S]*?)\};?\s*$/m,
        (m, body) => {
          const parts = body.split(',').map(s => s.trim()).filter(Boolean)
            .map(s => {
              const alias = s.match(/^([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)$/);
              return alias ? `${alias[2]} as ${alias[1]}` : s;
            });
          return `export { ${parts.join(', ')} };`;
        });
      return { contents: code, loader: 'js' };
    });
  },
};

// Renomeia SÓ propriedades internas auditadas uma a uma: objetos que
// nunca cruzam IPC p/ o renderer, nunca são gravados no store JSON e
// nunca vêm de API externa/Electron (detecção de sessão, classificação
// de FPS/F9, planos de sync, orçamento de varredura, sessão em memória).
// Prop nova só entra aqui depois de conferir esses três destinos —
// renomear campo persistido/IPC quebra leitura de dados antigos/tela.
const MANGLE_PROPS = new RegExp('^('
+ [
  'aliveWeak|aliveReason|currentAlive|hasBaseline|deterministic|delayMs',
  'shouldRestart|watcherError|needsElevation|retryable|fatal|excerpt',
  'helpers|threshold|childGameDirs|isGame|needsReconnect|errorCode',
  'phase|deferred|complete|batches|batchSize|concurrency',
  'nextRetryAt|missingIds|attempt|maxRestarts|restartDelayMs|mainMissing',
  'countingSince|confirmedAt|detection|explicitPid|currentPid|baselinePids',
  'knownNames|installLocations|graceMs|elapsedMs|processAlive|presentMonFound',
  'exeExists|spawnError|framesCaptured|silenceMs|maxAttempts|runtimeMs',
  'sessionActive|dedupeMs|minIntervalMs|windowMs|lastAcceptedAt|lastSource',
  'lastUpAt|heartbeatMs|parentPid|pollMs|debounceMs|candidates',
  'shouldRetry|confirmed|exitCode|misses|capturingPid|segments',
  'kindSources|shouldAttempt|snapshot|finalError|alive|processName',
  'lastSeenAt|fpsCtl|achUnlockedSession|lastSaveAt|pmRestartTimer|pollTimer',
  'foundAt|csvPath|presentmon|finishing|recordAttempt|justConfirmed',
  'truncated|truncateReason|maxCandidates|filesSeen|dirsVisited|symlinksSkipped',
  'maxFiles|maxDirs|isHelper|helperKind|foreground|rawCount',
  'malformed|stalled|justEnded|shouldSave|overlayShownOnce|endReason',
  'isNoise|inside|pathMentions|isNew|deadline|expired',
  'hasCookie|considerRoot|signalName|registered|lastF9At|lastToggleAt',
  'lastF9Source|watcherRunning|watcherReady|lastWatcherAt',
  'frameCount|knownPaths|watcherError|lastResult|achCandidates',
  'achMtimes|achCheckedAt|controller|snapshot|steamKnownArt|steamDetails',
  // Auditoria 2027-01-01 (enxugamento): retornos/opts internos de
  // sessão/FPS/catálogo/scan e métodos internos — nenhum cruza IPC,
  // store JSON ou API externa (conferido uso a uso em main+libs).
  'known|stats|roots|fresh|stale|ageMs|frames|columns|limit|action',
  'schemaFound|sourceUrl|urlsTried|matchedName|weight|valid',
  'needsRefresh|hasRefreshToken|record|knownName|exact|parentRelated',
  'explicitName|startedAfter|drives|extraFolders|onProgress|maxDepth',
  'fsImpl|artOnly|toggle|reset|noteProcess|polling|achSnapshot',
  'summary|library|collectDepth|progressEvery|currentRoot',
  'hydraFolders|userFolders|includeHydraLibrary|includeHydraFolders',
  'hydraLibraryDirs|seenExe',
  // v0.5.4: captura elevada em memória (nunca IPC/store/API).
  'pmTailTimer|pmElevatedPid|executablePath|nameKey|foregroundPid|processes|signals|score',
].join('|') + ')$');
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
    plugins: [cjsToEsm],
    // O pacote é só p/ Windows: dobrar process.platform remove os
    // branches "não é Windows" do bundle (o fonte segue portátil).
    define: { 'process.platform': '"win32"' },
    // console.* do processo principal não aparece p/ o usuário (app
    // gráfico, sem console) e o diagnóstico que importa já vai p/ o log
    // de atualização em arquivo. Fora do pacote; o fonte mantém os logs.
    // drop (não só pure) também tira chamada em posição de expressão.
    drop: ['console', 'debugger'],
    mangleProps: MANGLE_PROPS,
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
  if (rel === 'main.js') {
    // v0.5.4: o bundle do main viaja em brotli dentro do asar e um
    // bootstrap mínimo descompacta e compila em memória. O payload
    // de atualização continua gzip+b64 (o atualizador da v0.5.3 não
    // conhece brotli), mas o conteúdo já comprimido em brotli faz o
    // gzip final ~9 KB menor — é o que faz cache de capas + grade
    // em lotes + elevação caberem no limite de envio sem cortar
    // pedido. Fonte legível segue em src/; __dirname/__filename do
    // bundle apontam p/ src/main.js como antes.
    const packed = zlib.brotliCompressSync(Buffer.from(code), {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
    const bootstrap = [
      "const fs=require('fs'),path=require('path'),zlib=require('zlib'),",
      "Module=require('module');",
      "const code=zlib.brotliDecompressSync(",
      "fs.readFileSync(path.join(__dirname,'main.br'))).toString('utf8');",
      "const m=new Module(__filename,module);m.filename=__filename;",
      "m.paths=Module._nodeModulePaths(__dirname);",
      "m._compile(code,__filename);",
    ].join('');
    const after = writeOut(path.join('src', rel), bootstrap)
      + writeOut(path.join('src', 'main.br'), packed);
    record(`src/${rel} (+${inputs.length - 1} lib, brotli)`,
      before, after, 'bundle+br');
    return new Set(inputs);
  }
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
    // console do renderer não aparece p/ o usuário (app gráfico).
    drop: ['console', 'debugger'],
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
  const excludedLibs = [];
  for (const rel of allFiles) {
    if (bundled.has(rel)) continue; // já foi para dentro de um bundle
    // Lib não importada por nenhum entry não viaja (ver cabeçalho).
    if (rel.startsWith(`lib${path.sep}`) && rel.endsWith('.js')) {
      excludedLibs.push(rel);
      continue;
    }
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

  // THIRD-PARTY-NOTICES.md NÃO viaja no asar (orçamento do payload):
  // a licença do PresentMon já vai como extra-resource em
  // resources/presentmon/LICENSE.txt e a do Electron acompanha o
  // executável; o arquivo continua no repositório e o README aponta
  // onde cada licença está no pacote instalado.

  const totalBefore = rows.reduce((s, r) => s + r.before, 0);
  const totalAfter = rows.reduce((s, r) => s + r.after, 0);
  const fmt = n => n.toLocaleString('pt-BR');
  console.log(`build-app/ gerado (versão ${pkg.version}):`);
  for (const r of rows) {
    console.log(`  ${r.file.padEnd(38)} ${fmt(r.before).padStart(8)} -> ${fmt(r.after).padStart(8)}  (${r.how})`);
  }
  console.log(`  ${'TOTAL conteúdo'.padEnd(38)} ${fmt(totalBefore).padStart(8)} -> ${fmt(totalAfter).padStart(8)}`);
  // Estimativa do payload real: o manifesto usa encoding gzip, então o
  // b64 é 4/3 do asar COMPRIMIDO (a estimativa antiga ignorava o gzip
  // e assustava à toa). asar ≈ conteúdo + cabeçalho JSON (~280
  // bytes/arquivo); gzip do conteúdo concatenado aproxima o do asar.
  const estAsar = totalAfter + 512 + 280 * rows.length;
  // Ordem alfabética de caminho: é a ordem em que o asar guarda os
  // arquivos, então o gzip estimado fica perto do real.
  const ordered = [...contents].sort((a, b) => a.rel < b.rel ? -1 : 1);
  const gz = require('zlib').gzipSync(
    Buffer.concat(ordered.map(c => c.buf)), { level: 9 }).length;
  const estB64 = Math.ceil((gz + 280 * rows.length) / 3) * 4;
  console.log(`  asar estimado: ~${fmt(estAsar)} bytes; gzip do conteúdo: ${fmt(gz)}; b64 estimado: ~${fmt(estB64)} bytes (limite ~128.000; meça o asar real p/ confirmar)`);
  if (orphans.length) {
    console.log('  AVISO: JS fora de qualquer bundle (vai minificado arquivo a arquivo;');
    console.log('  se for código morto ou só de teste, ele está ocupando o asar à toa):');
    for (const rel of orphans) console.log(`    src/${rel}`);
  }
  if (excludedLibs.length) {
    console.log('  FORA DO PACOTE (lib não importada por main/preload; fica só no fonte):');
    for (const rel of excludedLibs) console.log(`    src/${rel}`);
  }
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
