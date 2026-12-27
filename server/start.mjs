import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { statSync, createReadStream, existsSync, readFileSync } from 'node:fs';
import { sessions } from './sessions.mjs';

import { blockedPath, modelPath } from './access.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const port = Number(process.env.PORT || 5173);
const host = process.env.HOST || '127.0.0.1';
const mode = process.argv.includes('--practice') ? 'practice' : process.argv.includes('--private') ? 'private' : process.argv.includes('--hosted') ? 'hosted' : process.env.SIRIUS_MODE || 'practice';
const hosted = mode === 'hosted';
const privateMode = mode !== 'practice';
const base = hosted ? new URL(process.env.PUBLIC_ORIGIN).origin : 'http://' + host + ':' + port;
if (hosted && process.argv.includes('--dev')) throw Error('Hosted mode requires a compiled app.');
if (!['private','practice','hosted'].includes(mode) || (mode === 'private' && host !== '127.0.0.1') ||
    (hosted && (!base.startsWith('https://') || !(process.env.SIRIUS_PASSWORD?.length >= 16))) ||
    (process.argv.includes('--dev') && host !== '127.0.0.1')) throw Error('Check deployment mode, binding and private HTTPS configuration.');
const access = sessions(mode,base,process.env.SIRIUS_PASSWORD);
delete process.env.UPSTOX_ACCESS_TOKEN;
delete process.env.SIRIUS_PASSWORD;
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
  if (hdr.host !== new URL(base).host || !['GET','HEAD','POST'].includes(req.method)) {
    res.writeHead(403).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
  if (hosted) res.setHeader('Strict-Transport-Security','max-age=31536000');
  const u = new URL(req.url, base),
    p = u.pathname;
  if (p.startsWith('/api/')) res.setHeader('Cache-Control','no-store');
  if (req.method === 'POST' && p !== '/api/session') return res.writeHead(403).end();
  if (p === '/healthz') return res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true}');
  if (blockedPath(p)) return res.writeHead(403).end();
  if (p.startsWith('/api/')) {
    if ((hdr.origin && hdr.origin !== base) || (hdr['sec-fetch-site'] && hdr['sec-fetch-site'] !== 'same-origin') || (req.method !== 'GET' && p !== '/api/session')) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const json = (code, data) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    const session = await access(req,res,p,json);
    if (!session) return;
    const {market,stream} = session;
    if (market.status().auth === 'Auth failed') return json(401,{error:'Token expired. Reconnect Upstox.'});
    try {
      if (p === '/api/ticks') return stream(res);
      if (p === '/api/candles') return json(200, await market.snapshot(u.searchParams.get('mode') === 'live'));
      if (p === '/api/breadth') return json(200, await market.breadth(Number(u.searchParams.get('target'))));
      return json(404, { error: 'No endpoint.' });
    } catch (e) {
      const code = /HTTP (401|403|429)/.exec(e.message)?.[1];
      return json(Number(code) || 502, { error: code === '429' ? 'Rate limited. Retry later.' :
        market.status().auth === 'Auth failed' ? 'Token expired. Reconnect Upstox.' :
        /Gap in/.test(e.message) ? 'Missing intervals. Waiting for confirmed data.' : 'Feed unavailable. Retry shortly.' });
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
    res.setHeader('Cache-Control','private, max-age=0, must-revalidate');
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
    (privateMode ? 'Connect in the app' : 'off | fictional Practice available') +
    '\nCtrl+C to stop.',
);
if (!hosted && process.platform === 'win32' && !process.argv.includes('--no-open'))
  spawn('explorer.exe', [url], { stdio: 'ignore', detached: true }).unref();
