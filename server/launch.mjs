import { prepare } from './models.mjs';
import { credential, maskedPrompt } from './credentials.mjs';
if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('Install Node.js 24 LTS or newer and reopen the launcher.');
  process.exit(1);
}
const privateMode = process.argv.includes('--private') && !process.argv.includes('--practice');
try {
  const value = await credential(privateMode, new URL('../.env', import.meta.url), process.env, maskedPrompt);
  delete process.env.UPSTOX_ACCESS_TOKEN;
  if (value) process.env.UPSTOX_ACCESS_TOKEN = value;
} catch (e) { console.error(e.message); process.exit(1); }
console.log('SIRIUS CAPITAL | Checking Kronos Base. First setup downloads about 429 MB once.');
try {
  await prepare();
} catch (e) {
  console.warn(e.message);
  console.warn('Opening the app. The browser can retry the model download when you click Forecast.');
}
await import('./start.mjs');
