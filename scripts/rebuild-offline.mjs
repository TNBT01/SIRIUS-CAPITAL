import { cp, mkdir, readFile, readdir, writeFile, stat } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { parseEnv } from 'node:util';
import { stripTypeScriptTypes } from 'node:module';

// Emergency offline app rebuild using the vendor assets already shipped in dist.
// The normal npm build remains authoritative when dependencies are available.
const root = resolve(import.meta.dirname, '..');
const old = join(root, 'dist');
const out = join(root, '.sirius-build-candidate');
if (await stat(out).catch(() => null)) throw Error('Candidate already exists. Move it aside before rebuilding.');
const assets = await readdir(join(old, 'assets'));
const asset = pattern => {
  const names = assets.filter(n => pattern.test(n));
  if (names.length !== 1) throw Error('Expected exactly one shipped asset for ' + pattern);
  return '/assets/' + names[0];
};
const wasm = asset(/^ort\.wasm\.bundle.*\.js$/);
const gpu = asset(/^ort\.webgpu\.bundle.*\.js$/);
const css = asset(/^main-.*\.css$/);
const icons = asset(/^icons-.*\.css$/);
await cp(old, out, { recursive: true, filter: path => {
  const name = relative(old, path).replaceAll('\\','/');
  // Old application entry and worker must not be served in the new build.
  if (name.split('/').some(p => /^\.env/i.test(p) || p.toLowerCase() === 'private') || /\.(?:zip|onnx|pem)$/i.test(name)) return false;
  return !/^assets\/(?:main|worker)-.*\.js$/.test(name) && name !== 'sirius' && !name.startsWith('sirius/');
}});
const moduleDir = join(out, 'sirius');
const sourceDir = join(root, 'src');
const env = parseEnv(await readFile(join(root,'.env.production'),'utf8').catch(e => {
  if (e.code === 'ENOENT') return '';
  throw e;
}));
async function compile(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const source = join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'site') await compile(source); continue; }
    if (!entry.name.endsWith('.ts') || entry.name === 'chronos.ts') continue;
    let code = stripTypeScriptTypes(await readFile(source, 'utf8'), { mode: 'transform' });
    code = code.replace(/^\s*import\s+['"][^'"]+\.css['"];?\s*$/gm,'')
      .replace(/^\s*import\s+['"]@fontsource-variable\/inter['"];?\s*$/gm,'')
      .replace(/(['"])(\.{1,2}\/[^'"]+)\.ts\1/g,'$1$2.js$1')
      .replaceAll("'onnxruntime-web/wasm'", JSON.stringify(wasm))
      .replaceAll("'onnxruntime-web/webgpu'", JSON.stringify(gpu))
      .replaceAll('"onnxruntime-web/wasm"', JSON.stringify(wasm))
      .replaceAll('"onnxruntime-web/webgpu"', JSON.stringify(gpu))
      .replaceAll('import.meta.env.VITE_MODELS_URL', JSON.stringify(env.VITE_MODELS_URL ?? ''));
    const dest = join(moduleDir, relative(sourceDir,source).replace(/\.ts$/,'.js'));
    await mkdir(resolve(dest,'..'),{recursive:true});
    await writeFile(dest,code);
  }
}
await compile(sourceDir);
await cp(join(sourceDir,'nifty/panel.css'),join(moduleDir,'panel.css'));
for (const path of ['app/index.html','en/app/index.html']) {
  const html = (await readFile(join(root,path),'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="'+icons+'"><link rel="stylesheet" href="'+css+'"><link rel="stylesheet" href="/sirius/panel.css">\n  </head>')
    .replace('/src/main.ts','/sirius/main.js');
  await writeFile(join(out,path),html);
}
for (const path of ['index.html', 'en/index.html']) {
  const shipped = await readFile(join(old, path), 'utf8');
  const links = shipped.match(/<(?:script|link) [^>]*crossorigin[^>]*>[^<]*(?:<\/script>)?/g) ?? [];
  let html = await readFile(join(root, path), 'utf8');
  const english = path.startsWith('en/');
  for (const name of ['header', 'footer']) {
    const partial = name + (english ? '-en' : '');
    const markup = (await readFile(join(sourceDir, 'site/partials', partial+'.html'), 'utf8'))
      .replaceAll('{{alt-href}}', english ? '/' : '/en/')
      .replaceAll('{{alt-lang}}', english ? 'es' : 'en')
      .replaceAll('{{alt-label}}', english ? 'ES' : 'EN')
      .replaceAll('{{alt-title}}', english ? 'Leer en espa\u00f1ol' : 'Read in English');
    html = html.replace('<!--#'+partial+'-->', markup);
  }
  html = html.replace('</head>', links.join('\n')+'\n</head>').replace(/<script type="module" src="\/src\/site\/site.ts"><\/script>/,'');
  await writeFile(join(out,path),html);
}
console.log('Offline app build staged in ' + out);
