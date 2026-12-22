import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { statSync, createReadStream, existsSync, readFileSync } from 'node:fs';
import { makeMarket } from './market.mjs';
import { ticker } from './ticks.mjs';
import { blockedPath, modelPath } from './access.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const port = 5173,
  host = '127.0.0.1',
  base = 'http://' + host + ':' + port;
const privateMode = process.argv.includes('--private') && !process.argv.includes('--practice');
const market = makeMarket(privateMode ? process.env.UPSTOX_ACCESS_TOKEN?.trim() : '');
delete process.env.UPSTOX_ACCESS_TOKEN;
const stream = ticker(market);
const models = resolve('models');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'application/javascript',
  '.js': 'application/javascript',
  '.woff2': 'font/woff2',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
};
function file(root, name, res) {
  let p = resolve(root, '.' + name);
  if (!p.startsWith(root + sep) && p !== root) {
    res.writeHead(403).end();
    return;
  }
  if (name.endsWith('/')) p = join(p, 'index.html');
  if (!statSync(p, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Content-Type', types[extname(p)] ?? 'application/octet-stream');
  res.setHeader('Content-Length', statSync(p).size);
  createReadStream(p)
    .on('error', () => res.destroy())
    .pipe(res);
}
async function local(req, res, next) {
  const hdr = req.headers;
  if (hdr.host !== host + ':' + port || (req.method !== 'GET' && req.method !== 'HEAD')) {
    res.writeHead(403).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const u = new URL(req.url, base),
    p = u.pathname;
  if (blockedPath(p)) return res.writeHead(403).end();
  if (p.startsWith('/api/')) {
    if ((hdr.origin && hdr.origin !== base) || (hdr['sec-fetch-site'] && hdr['sec-fetch-site'] !== 'same-origin') || req.method !== 'GET') {
      res.writeHead(403).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const json = (code, data) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (p === '/api/status') return json(200, { ...stream.status(), mode: privateMode ? 'private' : 'practice' });
    if (!market.connected) return json(401, { error: 'Upstox is off. Run PRIVATE.cmd and enter your read-only token in the terminal.' });
    try {
      if (p === '/api/ticks') return stream(res);
      if (p === '/api/candles') return json(200, await market.snapshot(u.searchParams.get('mode') === 'live'));
      if (p === '/api/breadth') return json(200, await market.breadth(Number(u.searchParams.get('target'))));
      return json(404, { error: 'No endpoint.' });
    } catch (e) {
      const message = /^(Upstox HTTP [0-9]{3} |NSE member list|Historical membership|Gap in |Invalid |Insufficient |Need 50)/.test(e.message)
        ? e.message
        : 'Feed unavailable. Check the network and broker access.';
      return json(502, { error: message });
    }
  }
  if (p.startsWith('/models/')) {
    if (!modelPath.test(p)) {
      res.writeHead(404).end();
      return;
    }
    if (p === '/models/manifest.json') {
      const m = JSON.parse(readFileSync(join(models, 'manifest.json'), 'utf8'));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ models: { base: m.models.base }, tokenizers: { tokbase: m.tokenizers.tokbase }, chronos: {} }));
    }
    return file(models, p.slice(7), res);
  }
  if (p === '/') {
    res.writeHead(302, { Location: '/en/app/?nifty=' + (privateMode ? 'live' : 'demo') }).end();
    return;
  }
  if (next) return next();
  // The compact distribution keeps one copy of each ONNX runtime binary.
  const wasm = /^\/assets\/(ort-wasm-simd-threaded(?:\.asyncify)?)-[a-zA-Z0-9_-]+\.wasm$/.exec(p);
  if (wasm) return file(resolve('dist'), '/ort/' + wasm[1] + '.wasm', res);
  file(resolve('dist'), p, res);
}
function serve(req, res, next) {
  local(req, res, next).catch(() => {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  });
}
if (process.argv.includes('--dev')) {
  await import('../scripts/copy-ort.mjs');
  const { createServer: dev } = await import('vite');
  const app = await dev({
    envDir: false,
    plugins: [
      {
        name: 'sirius',
        enforce: 'pre',
        configureServer(s) {
          s.middlewares.use(serve);
        },
      },
    ],
    server: { host, port, strictPort: true, cors: false, fs: { deny: ['**/.env*', '**/*.pem', '**/private/**', '**/.git/**', '**/*.onnx', '**/*.zip', '**/server/**', '**/tests/**'] } },
  });
  await app.listen();
} else {
  if (!existsSync('dist/en/app/index.html')) throw Error('Build first with npm ci and npm run build.');
  const server = createServer((req, res) => serve(req, res));
  server.on('clientError', (_, socket) => socket.destroy());
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, ok);
  });
}
const url = base + '/en/app/' + (privateMode ? '?nifty=live' : '?nifty=demo');
console.log(
  'SIRIUS CAPITAL   ' +
    url +
    '\nUpstox ' +
    (market.connected ? 'token supplied, verified on fetch' : privateMode ? 'missing token; fill .env locally and restart' : 'off | fictional Practice available') +
    '\nCtrl+C to stop.',
);
if (process.platform === 'win32' && !process.argv.includes('--no-open'))
  spawn('explorer.exe', [url], { stdio: 'ignore', detached: true }).unref();
