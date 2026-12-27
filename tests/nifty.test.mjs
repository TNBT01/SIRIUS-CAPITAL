import test from 'node:test';
import a from 'node:assert/strict';
import {
  STEP,
  byBreadth,
  adjacent,
  hm,
  dateIST,
  validTarget,
  measure,
  stats,
  agreement,
  backtestEnds,
  record,
  settle,
  practice,
} from '../src/nifty/core.ts';
import { clean, sessions, parseMembers, makeMarket, INDEX, joinKey, membersFor } from '../server/market.mjs';
import { decodeTick } from '../server/ticks.mjs';

const start = Date.parse('2026-03-17T09:15:00+05:30'),
  t = start + 12 * STEP,
  now = t + 1100;
const { bars, breadth } = practice();
const wire = bars.map((b) => [new Date(b.t).toISOString(), b.o, b.h, b.l, b.c, 777, 0]);
const members = Array.from({ length: 50 }, (_, i) => ({ name: 'M' + i, isin: 'INE' + String(i).padStart(9, '0') }));
const sample = members.map(({ name }, i) => ({ name, before: 10, close: i < 30 ? 11 : i < 47 ? 9 : 10, time: t - STEP, vol: i, priorVol: 25 }));

test('Practice only uses fictitious full workdays and zero index volume', () => {
  a.equal(bars.length, 900);
  a(bars.every((b) => b.v === 0 && b.a === 0));
  a.equal(breadth.get(t).list.length, 50);
  a.equal(dateIST(start), '2026-03-17');
  a.equal(hm(start), '09:15');
  a.equal(hm(bars.at(-1).t + STEP), '15:30');
});
test('Five-minute alignment excludes the forming bar and demands the immediate next target', () => {
  const b = clean(wire.slice().reverse(), now);
  a.equal(b.at(-1).t, t - STEP);
  a.equal(b.at(-1).v, 0);
  a(validTarget(b, t, now, true));
  a(!validTarget(b, t, t + STEP, true));
  a(!validTarget(b, t + STEP, now, true));
  a(!validTarget(b.slice(0, -1), t, now, true));
  a(!validTarget(bars, bars.at(-1).t + STEP, now, false));
  a(!adjacent(start - STEP, start));
  a(!adjacent(start + 4 * 86400000, start + 4 * 86400000 + STEP));
});
test('Strict timestamp, duplicate and invalid OHLC guards', () => {
  const row = wire[0];
  a.equal(clean([row, row], now).length, 1);
  a.throws(() => clean([row, [row[0], 10, 12, 9, 11]], now), /duplicate/);
  a.throws(() => clean([[row[0], 10, 5, 4, 11]], now), /OHLC/);
  a.throws(() => clean([['2026-03-17T09:15:00', 10, 11, 9, 10]], now), /timestamp/);
});
test('Historical partial days are omitted and a gap today stops live forecasts', () => {
  const b = clean(wire, now);
  a.equal(sessions(b.slice(2), now).length, b.length - 75);
  a.throws(
    () =>
      sessions(
        b.filter((x) => x.t !== start + STEP),
        now,
      ),
    /Gap/,
  );
});
test('Backtest boundaries exclude sessions and gaps', () => {
  const result = backtestEnds(bars, 150, 1000, 1);
  a.equal(result.length, 740);
  a(result.every((i) => adjacent(bars[i - 1].t, bars[i].t)));
  a.equal(backtestEnds(bars, 150, 5, 2).length, 5);
  a.deepEqual(backtestEnds(bars, 150, 2, 0), []);
});
test('Breadth separates prices and volume and requires all 50 stocks to agree or conflict', () => {
  const b = measure(t, sample);
  a.deepEqual([b.up, b.down, b.flat, b.active, b.volumeCount], [30, 17, 3, 24, 50]);
  a.equal(agreement(b, 2), 'Agree');
  a.equal(agreement(b, -1), 'Conflict');
  a.equal(agreement(b, 0), 'Mixed');
  const partial = measure(t, [...sample.slice(0, 48), { ...sample[48], time: t }, { ...sample[49], vol: null }]);
  a.equal(partial.missing, 1);
  a.equal(partial.volumeCount, 48);
  a.equal(agreement(partial, 1), 'Unavailable');
  a.equal(measure(t, [...sample, sample[0]]).missing, 50);
  a.equal(measure(start + STEP, sample).missing, 50);
});
test('First issuance is immutable, outcomes settle once, late and flat directions are excluded', () => {
  const rows = [],
    e = { target: t, mode: 'live', late: false, prior: 100, pred: 102, lo: 97, hi: 103 };
  a(record(rows, e));
  a(!record(rows, { ...e, pred: 96 }));
  a(!settle(rows, [{ t: t + STEP, c: 99 }]));
  a(settle(rows, [{ t, c: 103, o: 99 }]));
  a(!settle(rows, [{ t, c: 88, o: 88 }]));
  a.equal(rows[0].actual, 103);
  a.equal(rows[0].pred, 102);
  const r = stats([...rows, { ...e, late: true, actual: 700 }, { ...e, pred: 100, actual: 100 }]);
  a.equal(r.n, 1);
  a.equal(r.count, 2);
  a.equal(r.hits, 1);
  a.equal(r.mae, 0.5);
  a.equal(r.inside, 2);
  a(Math.abs(r.skill - 100 * (1 - 1 / 3)) < 1e-6);
  a.equal(stats([{ ...e, actual: 100 }]).skill, null);
});
test('NSE member format and historical list fail closed', async () => {
  const csv = 'Company Name,Symbol,ISIN Code\n' + members.map((m, i) => '"Name, ' + i + '",' + m.name + ',' + m.isin).join('\n');
  a.deepEqual(parseMembers(csv), members.map((m, i) => ({ ...m, symbol: m.name, company: 'Name, ' + i })));
  a.throws(() => parseMembers(csv.replace(members[0].isin, members[1].isin)));
  await a.rejects(() => membersFor('1990-01-01', '2026-03-17', async () => a.fail('No lookup for a past roster')), /Historical membership/);
});
test('Upstox candle and breadth adapter uses correct key, closed pairs and coalesced requests', async () => {
  const calls = [];
  const web = async (url, opt) => {
    calls.push(url);
    a.equal(opt.headers.Authorization, 'Bearer mock');
    if (url.includes('/v2/market/timings/')) return {ok:true,json:async()=>({status:'success',data:[
      {exchange:'NSE',start_time:Date.parse('2026-03-17T09:15:00+05:30'),end_time:Date.parse('2026-03-17T15:30:00+05:30')}
    ]})};
    if (url.includes(members[12].isin)) return { ok: false, status: 503 };
    const candles = url.includes('intraday') ? wire.slice(-75) : wire.slice(0, -75);
    return { ok: true, json: async () => ({ status: 'success', data: { candles } }) };
  };
  const api = makeMarket('mock', { clock: () => now, web, roster: async () => members, pause: async () => {} });
  const [live, replay] = await Promise.all([api.snapshot(true), api.snapshot(false)]);
  a.equal(live.bars.at(-1).t, t - STEP);
  a.equal(replay.bars.length, 825);
  a.equal(calls.filter(url=>url.includes('/historical-candle/')).length,2);
  a.equal(calls.filter(url=>url.includes('/v2/market/timings/')).length,1);
  a(calls.some((s) => s.endsWith('intraday/' + joinKey(INDEX))));
  a(calls.some((s) => s.endsWith('NSE_INDEX%7CNifty%2050/minutes/5/2026-03-16/2026-02-18')));
  const [b, c] = await Promise.all([api.breadth(t), api.breadth(t)]);
  a.equal(calls.filter(url=>url.includes('/historical-candle/')).length,52);
  a.deepEqual(b, c);
  a.equal(b.missing, 1);
  a.equal(b.volumeCount, 49);
  a.equal(agreement(b, 2), 'Unavailable');
  await a.rejects(() => api.breadth(t + STEP));
});
test('Missing and rejected credentials never generate a practice substitute', async () => {
  await a.rejects(() => makeMarket('').snapshot(true), /token/);
  await a.rejects(() => makeMarket('mock', { web: async () => ({ ok: false, status: 401 }) }).snapshot(false), /401/);
});
test('V3 binary LTPC only updates the requested index', () => {
  const box = (k, ...v) => {
    const b = Buffer.concat(v);
    return Buffer.concat([Buffer.from([k * 8 + 2, b.length]), b]);
  };
  const price = Buffer.alloc(8);
  price.writeDoubleLE(23567.25);
  const num = [];
  let x = t;
  while (x >= 128) {
    num.push((x % 128) + 128);
    x = Math.floor(x / 128);
  }
  num.push(x);
  const payload = Buffer.concat([Buffer.from([9]), price, Buffer.from([16, ...num])]);
  const packet = (key) => box(2, box(1, Buffer.from(key)), box(2, box(1, payload)));
  a.deepEqual(decodeTick(packet(INDEX)), { price: 23567.25, time: t });
  a.equal(decodeTick(packet('NSE_INDEX|Nifty Bank')), null);
  a.throws(() => decodeTick(packet(INDEX).subarray(0, 9)));
});
test('Breadth comparison drops late, incomplete, flat and ambiguous signals', () => {
  const r = {
    mode: 'live',
    late: false,
    prior: 100,
    pred: 102,
    actual: 103,
    lo: 97,
    hi: 103,
    target: t,
    breadthAt: t + 4000,
    breadth: measure(t, sample),
  };
  const g = byBreadth([
    r,
    { ...r, pred: 99 },
    { ...r, pred: 100 },
    { ...r, breadthAt: t + 61000 },
    { ...r, late: true },
    { ...r, breadth: measure(t, sample.slice(1)) },
    { ...r, breadth: undefined },
  ]);
  a.deepEqual([g.agree.hits, g.agree.n, g.conflict.hits, g.conflict.n], [1, 1, 0, 1]);
});
