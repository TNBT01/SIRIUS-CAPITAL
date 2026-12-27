import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { prepare } from './models.mjs';

if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('Install Node.js 24 LTS or newer and reopen the launcher.');
  process.exit(1);
}
if (!existsSync(new URL('../dist/en/app/index.html', import.meta.url))) {
  const npm = ['run','build'];
  const env={...process.env};
  delete env.SIRIUS_PASSWORD;
  delete env.UPSTOX_ACCESS_TOKEN;
  const win = process.platform==='win32';
  const run = args => spawnSync(win?'npm.cmd':'npm',args,{stdio:'inherit',shell:win,env});
  if (!existsSync(new URL('../node_modules/vite/package.json',import.meta.url)) && run(['ci']).status!==0)
    process.exit(1);
  if (run(npm).status!==0) process.exit(1);
}
console.log('SIRIUS CAPITAL | Preparing prediction resources. First setup downloads about 429 MB once.');
try {
  await prepare();
} catch (e) {
  console.warn(e.message);
  console.warn('Opening the app. The browser can retry the model download when you click Forecast.');
}
await import('./start.mjs');
