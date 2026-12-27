import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import type { Manifest, OrtLike, OrtSession } from '../src/engine/types.ts';

export async function baseRegression(original?: string, inspect?: (q: number[]) => void) {
  // Use the same CPU WASM runtime shipped with the application for both runs.
  const root = fileURLToPath(new URL('../', import.meta.url));
  const source = original || root;
  const runtime = process.env.SIRIUS_REGRESSION_RUNTIME || resolve(original || root, 'dist');
  const bundle = readdirSync(resolve(runtime, 'assets')).find(x => /^ort\.wasm\.bundle.*\.js$/.test(x));
  assert.ok(bundle, 'Build the application or supply the preserved dist directory.');
  const ort = await import(pathToFileURL(resolve(runtime, 'assets', bundle)).href) as typeof import('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = pathToFileURL(resolve(runtime, 'ort') + '/').href;
  const { practice, STEP, hm, dateIST } = await import(pathToFileURL(resolve(source, 'src/nifty/core.ts')).href) as typeof import('../src/nifty/core.ts');
  const { runKronos } = await import(pathToFileURL(resolve(source, 'src/engine/kronos.ts')).href) as typeof import('../src/engine/kronos.ts');
  const { fromKronos, summarize } = await import(pathToFileURL(resolve(source, 'src/forecast.ts')).href) as typeof import('../src/forecast.ts');
  const manifest = JSON.parse(readFileSync(new URL('../models/manifest.json', import.meta.url), 'utf8')) as Manifest;
  const meta = manifest.models.base!;
  const files = [manifest.tokenizers.tokbase!.enc, manifest.tokenizers.tokbase!.dec, meta.lm, meta.s2];
  const hashes: Record<string, string> = {};
  for (const f of files) {
    const data = readFileSync(new URL('../models/' + f.file, import.meta.url));
    hashes[f.file] = createHash('sha256').update(data).digest('hex');
    assert.equal(hashes[f.file], f.sha256);
  }
  const all = practice().bars;
  const day = dateIST(all.at(-1)!.t);
  const end = all.findIndex(c => dateIST(c.t) === day && hm(c.t) === '10:10');
  const bars = all.slice(end - 149, end + 1);
  assert.equal(bars.length, 150);
  const target = bars.at(-1)!.t + STEP;
  assert.equal(hm(target), '10:15');
  const sessions: OrtSession[] = [];
  try {
    for (const f of files) {
      const bytes = readFileSync(new URL('../models/' + f.file, import.meta.url));
      sessions.push(await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 }) as unknown as OrtSession);
    }
    const [enc, dec, lm, s2] = sessions;
    const params = { predLen: 1, samples: 20, seed: 42, batch: 8, temperature: 1, topP: 0.9, topK: 0 };
    const result = await runKronos(ort as unknown as OrtLike, { enc: enc!, dec: dec!, lm: lm!, s2: s2! }, meta, bars, [target], params);
    const f = { ...fromKronos(result, [target], bars.at(-1)!), times: [target], anchor: bars.at(-1)! };
    const s = summarize(f as Parameters<typeof summarize>[0]);
    inspect?.(f.q.map(level => level[0]!));
    return { runtime: ort.env.versions, backend: 'CPU WASM', hashes, inputHash: createHash('sha256').update(JSON.stringify(bars)).digest('hex'), params, target, mean: f.mean![0], median: s.endMedian, direction: Math.sign(s.endMedian - s.last), upwardShare: s.pUp };
  } finally { await Promise.all(sessions.map(s => s.release())); }
}
if (import.meta.main) {
  const baseline = process.argv[2] === '--baseline';
  const result = await baseRegression(baseline ? process.argv[3] : undefined);
  if (baseline) writeFileSync(new URL('./fixtures/base-baseline.json', import.meta.url), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  else assert.deepEqual(result, JSON.parse(readFileSync(new URL('./fixtures/base-baseline.json', import.meta.url), 'utf8')));
  console.log(JSON.stringify(result, null, 2));
}
