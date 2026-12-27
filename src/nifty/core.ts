import type { Candle } from '../engine/types.ts';

export const STEP = 300000;
export const IST = 19800000;
export const dateIST = (t: number) => new Date(t + IST).toISOString().slice(0, 10);
export const hm = (t: number) => new Date(t + IST).toISOString().slice(11, 16);
export function slot(t:number) {
  const hours=overrides.get(dateIST(t));
  const segment=hours?.find(x=>t>=x.start && t<x.end);
  return segment ? (t-segment.start)/STEP : ((t+IST)%86400000)/STEP-111;
}
type Segment = {start:number; end:number};
const overrides = new Map<string,Segment[]>();
export function setSession(day:string, sessions:Segment[]) {
  if (!Array.isArray(sessions) || !sessions.every(x=>Number.isSafeInteger(x.start) && Number.isSafeInteger(x.end) &&
    x.end>x.start && dateIST(x.start)===day && dateIST(x.end-1)===day)) return;
  overrides.set(day,sessions);
}
export function regular(t:number) {
  if (!Number.isSafeInteger(t) || t%STEP!==0) return false;
  const hours=overrides.get(dateIST(t));
  return hours ? hours.some(x=>t>=x.start && t+STEP<=x.end) : slot(t) >= 0 && slot(t) < 75 && ![0, 6].includes(new Date(t + IST).getUTCDay());
}
export const cutoff = (t: number) => Math.floor(t / STEP) * STEP;
export const adjacent = (a: number, b: number) => regular(a) && regular(b) && b - a === STEP && dateIST(a) === dateIST(b);
export type Mode = 'demo' | 'replay' | 'live';
export type Member = { name: string; before: number; close: number; vol: number | null; priorVol: number | null; time: number };
export type Breadth = {
  target: number;
  up: number;
  down: number;
  flat: number;
  missing: number;
  active: number;
  volumeCount: number;
  list: { name: string; symbol?: string; company?: string; change: number | null; volumeUp: boolean | null; volume?: number | null; volumeChange?: number | null; price?: number; day?: number; time?: number }[];
  reason?: string;
};
export function measure(target: number, rows: Member[], reason?: string): Breadth {
  const b: Breadth = { target, up: 0, down: 0, flat: 0, missing: 50, active: 0, volumeCount: 0, list: [], reason };
  if (!adjacent(target - 2 * STEP, target - STEP))
    return { ...b, reason: 'Two same-session closing prices required.' };
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.name || seen.has(r.name) || seen.size >= 50) return measure(target, [], 'Invalid member list.');
    seen.add(r.name);
    if (r.time !== target - STEP || ![r.before, r.close].every((v) => Number.isFinite(v) && v > 0)) continue;
    const change = (r.close / r.before - 1) * 100;
    let volumeUp = null;
    if (r.vol != null && r.priorVol != null && [r.vol, r.priorVol].every((v) => Number.isFinite(v) && v >= 0)) {
      volumeUp = r.vol > r.priorVol;
      b.volumeCount++;
      if (volumeUp) b.active++;
    }
    b.list.push({ name: r.name, change, volumeUp, volume: r.vol, price: r.close, time: r.time + STEP, volumeChange: r.priorVol != null && Number.isFinite(r.priorVol) && r.priorVol > 0 && r.vol != null && Number.isFinite(r.vol) && r.vol >= 0 ? 100 * (r.vol / r.priorVol - 1) : null });
    if (change > 0) b.up++;
    else if (change < 0) b.down++;
    else b.flat++;
    b.missing--;
  }
  b.list.sort((a, c) => (c.change ?? -Infinity) - (a.change ?? -Infinity));
  return b;
}
export function agreement(b: Omit<Breadth, 'list'> | undefined, delta: number | undefined) {
  if (!b || b.missing) return 'Unavailable';
  if (delta == null) return 'Awaiting forecast';
  if (delta === 0 || b.up === b.down) return 'Mixed';
  return delta > 0 === b.up > b.down ? 'Agree' : 'Conflict';
}
export function backtestEnds(bars: Candle[], look: number, windows: number, stride: number) {
  const ends: number[] = [];
  if (!Number.isInteger(stride) || stride < 1 || look < 1) return ends;
  for (let i = bars.length - 1; i >= look && ends.length < windows;) {
    if (adjacent(bars[i - 1]!.t, bars[i]!.t)) {
      ends.push(i);
      i -= stride;
    } else i--;
  }
  return ends.reverse();
}
export function validTarget(bars: Candle[], target: number, now: number, live: boolean) {
  const last = bars.at(-1);
  return !!last && adjacent(last.t, target) && (!live || cutoff(now) === target);
}
export type Entry = {
  id?: string;
  revisions?: {at:number; open?:number; high?:number; low?:number; close:number; volume?:number}[];
  target: number;
  mode: Mode;
  issued: number;
  model: string;
  prior: number;
  pred: number;
  up: number;
  bound?: string;
  lo: number;
  hi: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  actual?: number;
  actualOpen?: number;
  actualHigh?: number;
  actualLow?: number;
  actualVolume?: number;
  targetEnd?: number;
  direction?: 'Up'|'Down'|'Flat';
  movePct?: number;
  q?: number[];
  flat?: number;
  confirmedAt?: number;
  started?: number;
  finished?: number;
  publicationPrice?: number;
  backend?: string;
  settings?: Record<string, number | string>;
  source?: 'automatic' | 'manual';
  down?: number;
  expired?: boolean;
  contextBars?: Candle[];
  snapshot?: string;
  breadth?: Omit<Breadth, 'list'>;
  latency: number;
  seed?: number | string;
  context: number;
  paths: number;
  late: boolean;
  breadthAt?: number;
};
export function settle(rows: Entry[], bars: Candle[], reconcile=false) {
  const byTime = new Map(bars.map((c) => [c.t, c]));
  let changed = false;
  for (const row of rows) {
    const c = byTime.get(row.target);
    if (c && (row.actual === undefined || (reconcile && row.mode === 'live' &&
        (row.actual !== c.c || row.actualOpen !== c.o || row.actualLow !== c.l || row.actualHigh !== c.h || row.actualVolume !== c.v)))) {
      if (row.actual !== undefined) {
        (row.revisions ??= []).push({at:Date.now(),open:row.actualOpen,high:row.actualHigh,low:row.actualLow,close:row.actual,volume:row.actualVolume});
      }
      row.actual = c.c;
      row.actualOpen = c.o;
      row.actualHigh = c.h;
      row.actualLow = c.l;
      row.actualVolume = c.v;
      changed = true;
    }
  }
  return changed;
}
export function attachBreadth(row: Entry | undefined, value: Breadth, received: number) {
  if (!row || row.target !== value.target || row.actual !== undefined || (row.breadth && row.breadth.missing === 0)) return false;
  if (row.mode === 'live' && cutoff(received) !== row.target) return false;
  if (row.breadth && value.missing > row.breadth.missing) return false;
  const { list: _, ...compact } = value;
  row.breadth = compact;
  row.breadthAt = received;
  return true;
}
export function record(rows: Entry[], row: Entry) {
  if (rows.some((r) => r.mode === row.mode && r.target === row.target)) return false;
  rows.unshift(row);
  if (row.mode !== 'live') rows.splice(500);
  return true;
}
export function isExpired(r:Entry) {
  return r.mode === 'live' && Number.isFinite(r.issued) ? r.issued >= r.target + STEP : Boolean(r.expired ?? r.late);
}
export function stats(rows: Entry[]) {
  const done = rows.filter((r) => !isExpired(r) && r.actual !== undefined);
  let mae = 0,
    base = 0,
    hits = 0,
    n = 0,
    inside = 0;
  for (const r of done) {
    const a = r.actual!,
      d = (a - r.prior) * (r.pred - r.prior);
    if (d !== 0) n++;
    if (d > 0) hits++;
    mae += Math.abs(r.pred - a);
    base += Math.abs(r.prior - a);
    if (a >= r.lo && a <= r.hi) inside++;
  }
  return { count: done.length, hits, n, mae: done.length ? mae / done.length : null, skill: base ? 100 * (1 - mae / base) : null, inside };
}

// Count only complete, timely observations. Breadth is evaluated separately from the forecast.
export function byBreadth(rows: Entry[], limit=60) {
  const groups: { Agree: Entry[]; Conflict: Entry[] } = { Agree: [], Conflict: [] };
  for (const r of rows) {
    if (r.mode === 'live' && (r.breadthAt == null || r.breadthAt - r.target > limit*1000)) continue;
    const result = agreement(r.breadth, r.pred - r.prior);
    if (result === 'Agree' || result === 'Conflict') groups[result].push(r);
  }
  return { agree: stats(groups.Agree), conflict: stats(groups.Conflict) };
}

/** Fictional prices and members share a common market shock. No live prices are embedded. */
export function practice() {
  let state = 35891;
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const bars: Candle[] = [],
    breadth = new Map<number, Breadth>();
  let p = 24715;
  const prev = Array.from({ length: 50 }, () => ({ price: 200 + rand() * 2400, vol: 0 }));
  const round = (v: number) => Math.round(v * 100) / 100;
  for (let d = 0; d < 16; d++) {
    const start = Date.parse('2026-03-02T09:15:00+05:30') + d * 86400000;
    if (!regular(start)) continue;
    const priorCloses = prev.map(v => v.price);
    p += round((rand() - 0.5) * 115);
    for (let i = 0; i < 75; i++) {
      const t = start + i * STEP,
        o = round(p),
        move = (rand() + rand() + rand() - 1.5) * 0.0013 + 0.0002 * Math.sin(i / 5);
      const members = prev.map((v, j) => {
        const before = v.price,
          priorVol = v.vol;
        v.price = round(before * (1 + move + (rand() - 0.5) * 0.0035));
        v.vol = Math.floor((rand() + 0.12) * 200000);
        return { name: 'Stock ' + String(j + 1).padStart(2, '0'), before, priorVol, close: v.price, vol: v.vol, time: t };
      });
      p = round(o * (1 + members.reduce((acc, m) => acc + (m.close / m.before - 1), 0) / 50));
      bars.push({ t, o, h: round(Math.max(o, p) + rand() * 13), l: round(Math.min(o, p) - rand() * 13), c: p, v: 0, a: 0 });
      if (i < 74) {
        const b = measure(t + STEP, members);
        for (const item of b.list) {
          const j = Number(item.name.slice(6)) - 1;
          item.day = 100 * (members[j]!.close / priorCloses[j]! - 1);
        }
        breadth.set(t + STEP, b);
      }
    }
  }
  return { bars, breadth };
}
