import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { rename, unlink, lstat } from 'node:fs/promises';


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


export async function remember(path, token) {
  if (token && !/^[A-Za-z0-9._~-]{1,16384}$/.test(token)) throw Error('Invalid token.');
  const info = await lstat(path).catch(e=>{if (e.code!=='ENOENT') throw e;});
  if (info && !info.isFile()) throw Error('Local configuration must be a regular file.');
  const old = await readFile(path, 'utf8').catch(e => {
    if (e.code !== 'ENOENT') throw e;
    return '';
  });
  const entry = 'UPSTOX_ACCESS_TOKEN=' + token;
  const pattern = /^[ \t]*(?:export[ \t]+)?UPSTOX_ACCESS_TOKEN[ \t]*=.*$/gm;
  if (/^[ 	]*(?:export[ 	]+)?UPSTOX_ACCESS_TOKEN[ 	]*=[ 	]*(['"])[^\r\n]*$/m.test(old) &&
      old.split(/\r?\n/).some(line=>/^\s*(?:export\s+)?UPSTOX_ACCESS_TOKEN\s*=\s*(['"])(?!.*\1\s*(?:#.*)?$)/.test(line))) throw Error('Unsupported multiline token.');
  const next = pattern.test(old) ? old.replace(pattern, entry) : old + (old && !old.endsWith('\n') ? '\n' : '') + entry + '\n';
  if (parseEnv(next).UPSTOX_ACCESS_TOKEN !== token) throw Error('Cannot update local configuration.');
  const temp = path + '.' + crypto.randomUUID();
  await writeFile(temp, next, {flag:'wx',mode:0o600});
  try {
    const latest=await readFile(path,'utf8').catch(e=>{if (e.code==='ENOENT') return ''; throw e;});
    if (latest!==old) throw Error('Local configuration changed. Retry.');
    await rename(temp,path);
  }
  finally { await unlink(temp).catch(()=>{}); }
}
