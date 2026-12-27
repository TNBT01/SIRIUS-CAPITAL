import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { test } from 'node:test';
import { makeRng, sampleToken } from '../src/engine/sampling.ts';
import { baseRegression } from './base-regression.ts';

test('real Kronos Base CPU regression on the original practice fixture', { timeout: 600000 }, async () => {
  const path = new URL('./fixtures/base-baseline.json', import.meta.url);
  assert.ok(existsSync(path), 'The original real Base baseline must be established first.');
  const result = await baseRegression(undefined, q => assert.deepEqual(q, [
    24923.189453125, 24926.80859375, 24930.140625, 24936.04931640625, 24946.94921875
  ]));
  assert.deepEqual(result, JSON.parse(readFileSync(path, 'utf8')));
});

test('sampling: greedy, top-k and top-p restrict the support', () => {
  const logits = Float32Array.from([0, 5, 1, 4, -2]);
  const rng = makeRng(7);
  assert.equal(sampleToken(logits, 0, 5, 1, 1, 1, rng), 1);
  const seenK = new Set<number>();
  const seenP = new Set<number>();
  const seenAll = new Set<number>();
  for (let i = 0; i < 3000; i++) {
    seenK.add(sampleToken(logits, 0, 5, 1, 2, 1, rng));
    seenP.add(sampleToken(logits, 0, 5, 1, 0, 0.5, rng));
    seenAll.add(sampleToken(logits, 0, 5, 2, 0, 1, rng));
  }
  assert.deepEqual([...seenK].sort(), [1, 3]);
  assert.deepEqual([...seenP].sort(), [1]);
  assert.equal(seenAll.size, 5);
  assert.equal(makeRng(3)(), makeRng(3)());
});

