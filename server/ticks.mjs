import { INDEX } from './market.mjs';
import { cutoff, regular, dateIST } from '../src/nifty/core.ts';
// Minimal LTPC reader for https://assets.upstox.com/feed/market-data-feed/v3/MarketDataFeed.proto
// FeedResponse.feeds (map) -> Feed.ltpc -> LTPC.ltp, LTPC.ltt. Other fields are skipped.
function* fields(bytes) {
  let pos = 0;
  function take(n) {
    if (!Number.isSafeInteger(n) || n < 0 || pos + n > bytes.length) throw Error('Invalid protobuf length');
    const offset = pos;
    pos += n;
    return bytes.subarray(offset, pos);
  }
  function uint() {
    let value = 0;
    for (let i = 0; i < 10; i++) {
      if (pos === bytes.length) throw Error('Truncated integer');
      const x = bytes[pos++];
      value += (x & 127) * 2 ** (7 * i);
      if (x < 128) return value;
    }
    throw Error('Invalid integer');
  }
  while (pos < bytes.length) {
    const h = uint(),
      wire = h & 7;
    if (wire === 0) yield [h >>> 3, uint()];
    else if (wire === 1) yield [h >>> 3, take(8).readDoubleLE(0)];
    else if (wire === 2) yield [h >>> 3, take(uint())];
    else if (wire === 5) take(4);
    else throw Error('Invalid wire format');
  }
}
export const FRESH_MS = 30000;
const positive = n => typeof n === 'number' && Number.isFinite(n) && n > 0;
const timestamp = n => Number.isSafeInteger(n) && n > 0 ? n : null;
const map = bytes => new Map(fields(bytes));
export function decodeFrame(bytes) {
  const parts = [...fields(Buffer.from(bytes))];
  const head = new Map(parts);
  const type = head.get(1) ?? 0;
  if (![0, 1, 2].includes(type)) throw Error('Invalid feed type');
  const feedTime = timestamp(head.get(3));
  const status = {};
  if (Buffer.isBuffer(head.get(4))) {
    for (const [id, value] of fields(head.get(4))) {
      if (id !== 1 || !Buffer.isBuffer(value)) continue;
      const entry = map(value), segment = entry.get(1)?.toString();
      if (segment === 'NSE_EQ' || segment === 'NSE_INDEX') status[segment] = entry.get(2) ?? 0;
    }
  }
  const quotes = [];
  for (const [id, value] of parts) {
    if (id !== 2 || !Buffer.isBuffer(value)) continue;
    const entry = map(value);
    const key = entry.get(1)?.toString();
    if (!key || !Buffer.isBuffer(entry.get(2))) continue;
    const data = map(entry.get(2)).get(1);
    if (!Buffer.isBuffer(data)) continue;
    const ltpc = map(data);
    const price = ltpc.get(1), cp = ltpc.get(4);
    if (!positive(price)) continue;
    quotes.push({ key, price, time: timestamp(ltpc.get(2)), feedTime, cp: positive(cp) ? cp : null, source: type === 1 ? 'stream' : 'snapshot' });
  }
  return { type, feedTime, status, quotes };
}
export function decodeTick(bytes) {
  const q = decodeFrame(bytes).quotes.find(x => x.key === INDEX && x.time);
  return q ? { price: q.price, time: q.time } : null;
}

export function mergeQuote(old, next, now) {
  if ((next.time && next.time > now + 5000) || (next.feedTime && next.feedTime > now + 5000)) return old;
  if (old) {
    if (next.time && old.time && next.time < old.time) return old;
    if (!next.time && old.time) return old;
    if (next.feedTime && old.feedTime && next.feedTime < old.feedTime) return old;
    if (next.time === old.time && next.price === old.price && (next.cp == null || next.cp === old.cp) && next.source === old.source) return old;
  }
  return { ...next, cp: next.cp ?? (old?.time && next.time && dateIST(old.time) === dateIST(next.time) ? old.cp : null) };
}

export function ticker(market, { clock = Date.now, Socket = WebSocket, retryMs = 2000 } = {}) {
  const clients = new Set(), quotes = new Map();
  let ws, reconnect, interval, handshake, pending = false, generation = 0, tries = 0, people = [], day = '', rosterPending = false;
  let phase = 'Waiting for data', segment = {}, marketTime = 0, lastRosterAttempt = 0;
  const keys = () => [INDEX, ...people.map(m => 'NSE_EQ|' + m.isin)];
  const isOpen = key => regular(cutoff(clock())) && (segment[key.split('|')[0]] ?? segment.NSE_EQ) === 2;
  const fresh = q => !!q && q.source === 'stream' && !!q.time && clock() - q.time <= FRESH_MS && q.time <= clock() + 5000 && dateIST(q.time) === dateIST(clock()) && isOpen(q.key);
  function status() {
    const q = quotes.get(INDEX), indexFresh = fresh(q);
    const stocks = people.map(m => quotes.get('NSE_EQ|' + m.isin));
    const count = stocks.filter(fresh).length;
    const present = stocks.filter(Boolean).length;
    const health = market.status();
    let state = phase;
    if (!market.connected) state = 'Missing token';
    else if (health.auth === 'Auth failed') state = 'Auth failed';
    else if (!regular(cutoff(clock())) || (segment.NSE_INDEX ?? segment.NSE_EQ) != null && !isOpen(INDEX)) state = 'Market closed';
    else if (phase === 'Waiting for data' || phase === 'Connected') state = indexFresh ? count === 50 ? 'Live' : 'Partial' : q?.source === 'stream' ? 'Stale' : 'Waiting for data';
    return { ...health, serverNow: clock(), socket: phase, exchange: segment.NSE_INDEX ?? segment.NSE_EQ ?? null, state, index: indexFresh ? 'Live' : q ? state === 'Market closed' ? 'Market closed' : q.source === 'snapshot' ? 'Snapshot' : 'Stale' : 'Waiting for data',
      indexTime: q?.time ?? null, feedTime: q?.feedTime ?? null, marketTime: marketTime || null, age: q?.time ? Math.max(0, clock() - q.time) : null,
      fresh: count, stale: present - count, missing: 50 - present, roster: people.length, rosterValidation: people.length !== 50 ? 'Unavailable' : people.every(m => m.instrumentVerified) ? 'Instrument master verified' : 'NSE ISIN mapping', open: isOpen(INDEX), freshnessMs: FRESH_MS };
  }
  let candle;
  const payload = () => ({ status: status(), index: quotes.get(INDEX) ?? null, candle, stocks: people.map(m => {
    const q = quotes.get('NSE_EQ|' + m.isin);
    return { name: m.name, symbol: m.symbol || m.name, company: m.company || m.name, price: q?.price ?? null, cp: q?.cp ?? null, time: q?.time ?? null, feedTime: q?.feedTime ?? null, source: q?.source ?? null, fresh: fresh(q) };
  }) });
  const send = res => { if (!res.destroyed && !res.writableNeedDrain) res.write('data: ' + JSON.stringify(payload()) + '\n\n'); };
  const broadcast = () => { for (const res of clients) send(res); };
  function closeSocket() {
    clearTimeout(handshake);
    const old = ws;
    ws = undefined;
    if (old) { old.onopen = old.onmessage = old.onclose = old.onerror = null; old.close(); }
    for (const [key, q] of quotes) quotes.set(key, { ...q, source: 'snapshot' });
    segment = {};
    candle = undefined;
  }
  function retry() {
    clearTimeout(reconnect);
    if (!clients.size || market.status().auth === 'Auth failed') return;
    phase = 'Reconnecting';
    reconnect = setTimeout(() => void open(), Math.min(60000, retryMs * 2 ** Math.min(tries++, 5)));
    broadcast();
  }
  async function roster() {
    if (rosterPending) return;
    rosterPending = true;
    lastRosterAttempt = clock();
    const currentDay = dateIST(clock()), g = generation;
    try {
      const next = await market.members(currentDay);
      if (g !== generation || !clients.size || dateIST(clock()) !== currentDay) return;
      if (next.length !== 50 || new Set(next.map(m => m.isin)).size !== 50) throw Error('Invalid roster');
      const changed = keys().join() !== [INDEX, ...next.map(m => 'NSE_EQ|' + m.isin)].join();
      people = next; day = currentDay;
      for (const key of quotes.keys()) if (!keys().includes(key)) quotes.delete(key);
      if (changed && ws) { closeSocket(); retry(); }
    } catch { /* index remains available if the list fails */ }
    finally { rosterPending = false; }
  }
  async function open() {
    if (!clients.size || pending || ws || !market.connected) return;
    pending = true;
    phase = tries ? 'Reconnecting' : 'Connecting';
    const g = generation;
    try {
      if (day && day !== dateIST(clock())) { people = []; quotes.clear(); day = ''; marketTime = 0; }
      if (people.length !== 50 || day !== dateIST(clock())) await roster();
      if (!clients.size || g !== generation) return;
      const auth = await market.authorize();
      if (!clients.size || g !== generation) return;
      const url = new URL(auth.authorized_redirect_uri);
      if (url.protocol !== 'wss:' || !url.hostname.endsWith('.upstox.com') || url.username || url.password) throw Error('Invalid broker endpoint');
      const socket = new Socket(url);
      ws = socket;
      socket.binaryType = 'arraybuffer';
      handshake = setTimeout(() => { if (socket === ws) { closeSocket(); retry(); } }, 15000);
      let subscribed = false;
      socket.onopen = () => {
        if (socket !== ws || subscribed) return;
        subscribed = true;
        clearTimeout(handshake);
        phase = 'Waiting for data';
        socket.send(Buffer.from(JSON.stringify({ guid: crypto.randomUUID(), method: 'sub', data: { mode: 'ltpc', instrumentKeys: keys() } })));
        broadcast();
      };
      socket.onmessage = event => {
        if (socket !== ws) return;
        try {
          const frame = decodeFrame(event.data);
          if (frame.type === 2 && (!frame.feedTime || (frame.feedTime >= marketTime && frame.feedTime <= clock() + 5000))) {
            Object.assign(segment, frame.status);
            marketTime = frame.feedTime || marketTime;
          }
          const allowed = new Set(keys());
          for (const q of frame.quotes) {
            if (!allowed.has(q.key)) continue;
            const previous = quotes.get(q.key);
            const next = mergeQuote(previous, q, clock());
            if (next) quotes.set(q.key, next);
            // Aggregate every accepted exchange update before the one-second SSE batch.
            if (q.key !== INDEX || next === previous || next?.source !== 'stream' || !q.time || !fresh(next) ||
                cutoff(q.time)!==cutoff(clock()) || (candle && q.time<candle.time)) continue;
            const start = cutoff(q.time);
            if (candle?.t !== start) {
              candle={t:start,o:q.price,h:q.price,l:q.price,c:q.price,time:q.time};
            } else {
              candle.h=Math.max(candle.h,q.price);
              candle.l=Math.min(candle.l,q.price);
              candle.c=q.price;
              candle.time=q.time;
            }
          }
          if (frame.type === 1 && frame.quotes.length) { phase = 'Connected'; tries = 0; }
        } catch { /* malformed frames have no effect */ }
      };
      socket.onclose = () => { if (socket === ws) { closeSocket(); retry(); } };
      socket.onerror = () => { if (socket === ws) { closeSocket(); retry(); } };
    } catch { if (g === generation) retry(); }
    finally {
      pending = false;
      if (g !== generation && clients.size && !ws) void open();
    }
  }
  function stream(res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    clients.add(res);
    send(res);
    if (clients.size === 1) {
      interval = setInterval(() => {
        if (day && day !== dateIST(clock())) { people = []; quotes.clear(); day = ''; marketTime = 0; closeSocket(); retry(); }
        if (people.length !== 50 && clock() - lastRosterAttempt > 60000 && !pending && ws) void roster();
        broadcast();
      }, 1000);
      void open();
    }
    res.on('close', () => {
      clients.delete(res);
      if (!clients.size) {
        generation++; clearInterval(interval); clearTimeout(reconnect);
        closeSocket(); phase = 'Waiting for data'; tries = 0;
      }
    });
  }
  stream.close = () => {
    for (const client of clients) client.end();
    clients.clear();
    generation++;
    clearInterval(interval);
    clearTimeout(reconnect);
    closeSocket();
  };
  stream.status = status;
  return stream;
}