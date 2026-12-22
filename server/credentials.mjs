import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

export async function createBlank(path) {
  try { await writeFile(path, 'UPSTOX_ACCESS_TOKEN=\n', { flag: 'wx', mode: 0o600 }); }
  catch (e) { if (e.code !== 'EEXIST') throw e; }
}
export async function credential(privateMode, path, env = process.env, prompt = async () => '') {
  if (!privateMode) return ''; // Practice never opens the credential file.
  let value = env.UPSTOX_ACCESS_TOKEN?.trim();
  if (!value) {
    try { value = parseEnv(await readFile(path, 'utf8')).UPSTOX_ACCESS_TOKEN?.trim(); }
    catch (e) { if (e.code !== 'ENOENT') throw Error('Cannot load the local credential file.'); }
  }
  value ||= (await prompt()).trim();
  if (value && (!/^[A-Za-z0-9._~-]+$/.test(value) || value.length > 16384)) throw Error('Enter only the raw Analytics Token locally.');
  return value || '';
}

export async function maskedPrompt() {
  if (!process.stdin.isTTY) return '';
  const mute = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const rl = createInterface({ input: process.stdin, output: mute, terminal: true, historySize: 0 });
  process.stderr.write('Upstox read-only Analytics Token (session only, input hidden): ');
  return new Promise(resolve => {
    rl.once('close', () => { process.stderr.write('\n'); resolve(''); });
    rl.once('SIGINT', () => rl.close());
    rl.question('', value => { resolve(value); rl.close(); });
  });
}
