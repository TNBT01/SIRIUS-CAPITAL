import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { ensure } from '../server/models.mjs';

const fixture = Buffer.from('Test bytes for model integrity checks.');
const meta = { file: 'base_test.onnx', bytes: fixture.length, sha256: createHash('sha256').update(fixture).digest('hex') };
async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'sirius-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return [dir, join(dir, meta.file)];
}
test('First install skips every previously verified file', async (t) => {
  const [dir, p] = await temp(t);
  await ensure(meta, dir, async () => new Response(fixture));
  await ensure(meta, dir, async () => {
    throw Error('No network expected');
  });
  assert.deepEqual(await readFile(p), fixture);
});
test('Incomplete weights resume using Range and a correct checksum', async (t) => {
  const [dir, p] = await temp(t);
  await writeFile(p + '.part', fixture.subarray(0, 4));
  await ensure(meta, dir, async (url, opts) => {
    assert.equal(opts.headers.Range, 'bytes=4-');
    return new Response(fixture.subarray(4), {
      status: 206,
      headers: { 'Content-Range': 'bytes 4-' + (fixture.length - 1) + '/' + fixture.length },
    });
  });
  assert.deepEqual(await readFile(p), fixture);
});
test('A full response replaces a partial file even if Range is ignored', async (t) => {
  const [dir, p] = await temp(t);
  await writeFile(p + '.part', Buffer.from('old'));
  await ensure(meta, dir, async () => new Response(fixture));
  assert.deepEqual(await readFile(p), fixture);
});
test('Corrupt model download is rejected and the second mirror is checked', async (t) => {
  const [dir, p] = await temp(t);
  const urls = [];
  await ensure(meta, dir, async (url) => {
    urls.push(url);
    return new Response(urls.length === 1 ? Buffer.alloc(fixture.length) : fixture);
  });
  assert.equal(urls.length, 2);
  assert.notEqual(urls[0], urls[1]);
  assert.deepEqual(await readFile(p), fixture);
});
test('Two corrupt files cannot be promoted to the local model path', async (t) => {
  const [dir, p] = await temp(t);
  await assert.rejects(() => ensure(meta, dir, async () => new Response(Buffer.alloc(fixture.length))), /Cannot install/);
  await assert.rejects(() => readFile(p), { code: 'ENOENT' });
});
