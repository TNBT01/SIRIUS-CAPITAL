import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, stat, rename, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';

export const folder = fileURLToPath(new URL('../models/', import.meta.url));
const origins = ['https://kronos-models.aminox.dev/', 'https://kronos.aminox.dev/models/'];
const choices = ['base'];
const sizeOf = async (path) => (await stat(path).catch(() => null))?.size ?? 0;
async function valid(path, meta) {
  if ((await sizeOf(path)) !== meta.bytes) return false;
  const hash = createHash('sha256');
  for await (const piece of createReadStream(path)) hash.update(piece);
  return hash.digest('hex') === meta.sha256;
}

// A partial download is never served by the app. Resume it when the origin accepts Range.
export async function ensure(meta, dir = folder, web = fetch) {
  if (!/^[a-z0-9_]+\.onnx$/.test(meta.file)) throw Error('Invalid filename.');
  const path = join(dir, meta.file),
    tmp = path + '.part';
  if (await valid(path, meta)) return;
  if (await valid(tmp, meta)) {
    await rename(tmp, path);
    return;
  }
  console.log('Downloading ' + meta.file + ' (' + (meta.bytes / 1e6).toFixed(1) + ' MB)');
  for (const origin of origins) {
    try {
      let offset = await sizeOf(tmp);
      if (offset >= meta.bytes) {
        await rm(tmp, { force: true });
        offset = 0;
      }
      const headers = { 'Accept-Encoding': 'identity' };
      if (offset) headers.Range = 'bytes=' + offset + '-';
      const response = await web(origin + meta.file, { headers, signal: AbortSignal.timeout(1800000) });
      if (response.status === 200) offset = 0;
      else if (response.status !== 206 || !response.headers.get('content-range')?.startsWith('bytes ' + offset + '-')) {
        await response.body?.cancel();
        throw Error('HTTP ' + response.status + ' or incorrect byte range');
      }
      if (!response.body) throw Error('Empty response');
      let saved = offset,
        last = Math.floor((10 * offset) / meta.bytes);
      if (offset) console.log('Resuming at ' + Math.floor(offset / 1e6) + ' MB');
      async function* progress(source) {
        for await (const chunk of source) {
          saved += chunk.byteLength;
          if (saved > meta.bytes) throw Error('Unexpected file length');
          const tenth = Math.floor((10 * saved) / meta.bytes);
          if (meta.bytes > 20000000 && tenth > last) {
            console.log('  ' + tenth * 10 + '%');
            last = tenth;
          }
          yield chunk;
        }
      }
      await pipeline(response.body, progress, createWriteStream(tmp, { flags: offset ? 'a' : 'w' }));
      if (saved < meta.bytes) throw Error('Incomplete download');
      if (!(await valid(tmp, meta))) {
        await rm(tmp, { force: true });
        throw Error('Unexpected model checksum');
      }
      await rename(tmp, path);
      return;
    } catch (e) {
      console.warn('Download failed for ' + meta.file + ' on ' + new URL(origin).hostname + ' (' + e.message + ').');
    }
  }
  throw Error('Cannot install ' + meta.file + '. Check your connection and run START.cmd again. Verified files will be reused.');
}

export async function prepare(names = ['base']) {
  const m = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
  await mkdir(folder, { recursive: true });
  for (const key of names.includes('all') ? choices : names) {
    if (!choices.includes(key)) throw Error('Choose ' + choices.join(', ') + ' or all');
    const model = m.models[key];
    const tokenizer = model && m.tokenizers[model.tokenizer];
    const files = [tokenizer.enc, tokenizer.dec, model.s2, model.lm];
    for (const file of files) await ensure(file);
    console.log(model.label, 'verified');
  }
}
if (import.meta.main) {
  try {
    await prepare(process.argv.length > 2 ? process.argv.slice(2) : undefined);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
