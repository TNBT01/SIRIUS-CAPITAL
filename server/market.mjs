import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { setSession, STEP, dateIST, regular, slot, cutoff, measure } from '../src/nifty/core.ts';
const DAY = 86400000;
export const INDEX = 'NSE_INDEX|Nifty 50';
export const joinKey = (key) => encodeURIComponent(key) + '/minutes/5';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function clean(rows, now, stock = false) {
  const seen = new Map();
  for (const [s, op, hi, lo, cl, vol] of rows) {
    if (typeof s !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(s)) throw Error('Invalid candle timestamp.');
    const t = Date.parse(s);
    if (!regular(t) || t + STEP > now) continue;
    const [o, h, l, c] = [op, hi, lo, cl].map(Number);
    if (![o, h, l, c].every((v) => Number.isFinite(v) && v > 0) || h < Math.max(o, c) || l > Math.min(o, c))
      throw Error('Invalid OHLC. Refresh the feed.');
    const item = { t, o, h, l, c, v: stock && Number.isFinite(vol) && vol >= 0 ? vol : stock ? null : 0, a: 0 };
    if (seen.has(t) && JSON.stringify(item) !== JSON.stringify(seen.get(t))) throw Error('Conflicting duplicate row.');
    seen.set(t, item);
  }
  return [...seen.values()].sort((a, b) => a.t - b.t);
}
export function sessions(rows, now) {
  const grouped = new Map();
  for (const c of rows) {
    const key = dateIST(c.t);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(c);
  }
  const bars = [];
  for (const [day, group] of grouped) {
    if (group.some((c, i) => slot(c.t) !== i)) {
      if (day === dateIST(now)) throw Error('Gap in today’s candles. Waiting for a complete feed.');
      continue;
    }
    if (day === dateIST(now) || group.length === 75) bars.push(...group);
  }
  return bars;
}
export function parseMembers(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else if (!quoted && cell.trim()) throw Error('Invalid member CSV quoting.');
      else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(cell.trim()); cell = '';
      if (c === '\n') { if (row.some(Boolean)) rows.push(row); row = []; }
    } else cell += c;
  }
  if (quoted) throw Error('Invalid member CSV quoting.');
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  const head = rows.shift(),
    symbol = head?.indexOf('Symbol'),
    isin = head?.indexOf('ISIN Code'),
    company = head?.indexOf('Company Name');
  if ([symbol, isin, company].some(x => x == null || x < 0)) throw Error('Invalid member CSV columns.');
  const names = rows.map((row) => ({ name: row[symbol], symbol: row[symbol], company: row[company], isin: row[isin] }));
  if (
    names.length !== 50 ||
    names.some((x) => !x.company || !/^[A-Z0-9&_-]+$/.test(x.name) || !/^INE[A-Z0-9]{9}$/.test(x.isin)) ||
    new Set(names.map((x) => x.isin)).size !== 50 ||
    new Set(names.map((x) => x.name)).size !== 50
  )
    throw Error('Need 50 unique NSE members.');
  return names;
}
export function verifyMemberKeys(people, master) {
  if (!Array.isArray(master)) throw Error('Invalid Upstox instrument master.');
  const keys = new Map();
  for (const item of master) {
    if (item?.segment !== 'NSE_EQ' || item.instrument_type !== 'EQ') continue;
    if (item.instrument_key !== 'NSE_EQ|' + item.isin) continue;
    keys.set(item.instrument_key, (keys.get(item.instrument_key) ?? 0) + 1);
  }
  if (people.some(m => keys.get('NSE_EQ|' + m.isin) !== 1)) throw Error('NSE member list conflicts with the Upstox instrument master.');
  return people.map(m => ({ ...m, instrumentVerified: true }));
}

async function validateCurrentRoster(people, web) {
  let master;
  try {
    const res = await web('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz', { signal: AbortSignal.timeout(8000), redirect: 'error' });
    if (!res.ok) throw Error('Master unavailable');
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 50 * 1024 * 1024) throw Error('Master too large');
    const raw = bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes, { maxOutputLength: 100 * 1024 * 1024 }) : bytes;
    master = JSON.parse(raw.toString('utf8'));
    if (!Array.isArray(master)) throw Error('Invalid master');
  } catch {
    // shortcut: the official NSE list still supplies the documented NSE_EQ|ISIN keys when the BOD master is unreachable.
    return people.map(m => ({ ...m, instrumentVerified: false }));
  }
  return verifyMemberKeys(people, master);
}

export async function membersFor(day, today, web = fetch) {
  // A dated membership file is required for historical sessions. Never project today's list backwards.
  let people;
  try {
    people = parseMembers(await readFile(new URL('../private/members-' + day + '.csv', import.meta.url), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (people) return day === today ? validateCurrentRoster(people, web) : people;
  if (day !== today) throw Error('Historical membership missing. Add private/members-' + day + '.csv for that date.');
  for (const url of [
    'https://archives.nseindia.com/content/indices/ind_nifty50list.csv',
    'https://www.niftyindices.com/IndexConstituent/ind_nifty50list.csv',
    'https://nsearchives.nseindia.com/content/indices/ind_nifty50list.csv',
  ]) {
    try {
      const res = await web(url, { signal: AbortSignal.timeout(5500), redirect: 'error' });
      if (res.ok) { people = parseMembers(await res.text()); break; }
    } catch { /* try the next official location */ }
  }
  if (!people) throw Error('NSE member list unavailable. Supply the dated CSV in private/.');
  return validateCurrentRoster(people, web);
}
export function makeMarket(token, { web = fetch, clock = Date.now, roster = membersFor, pause = sleep } = {}) {
  const cache = new Map();
  const health = { auth: token ? 'Unverified' : 'Missing token', candles: 'Waiting for data', confirmed: null, error: '' };
  const cooldowns = new Map();
  function once(key, ttl, fn) {
    const now = clock(),
      old = cache.get(key);
    if (old && old.until > now) return old.promise;
    const item = { until: Infinity, promise: Promise.resolve().then(fn) };
    cache.set(key, item);
    item.promise.then(
      () => {
        item.until = clock() + ttl;
      },
      () => {
        item.until = clock() + 3000;
      },
    );
    for (const [k, x] of cache) if (x.until < now) cache.delete(k);
    return item.promise;
  }
  async function request(path, lane = 'authorize', version='v3') {
    if (!token) throw Error('Connect your Upstox token.');
    if (clock() < (cooldowns.get(lane) ?? 0)) throw Error('Upstox HTTP 429 · Rate limited; waiting before retry.');
    let r;
    try { r = await web('https://api.upstox.com/'+version+'/' + path, {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(11000),
      redirect: 'error',
    }); } catch { health.error = 'Broker network unavailable. Retry connection.'; throw Error(health.error); }
    if (!r.ok) {
      if ([401, 403].includes(r.status)) health.auth = 'Auth failed';
      if (r.status === 429) cooldowns.set(lane, clock() + Math.min(120000, Math.max(30000, Number(r.headers?.get('retry-after')) * 1000 || 0)));
      health.error = 'Upstox HTTP ' + r.status + ([401, 403].includes(r.status) ? ' · Verify your access token.' : ' · Retry later.');
      throw Error(health.error);
    }

    const doc = await r.json();
    if (doc.status !== 'success' || !doc.data) throw Error('Upstox returned no data.');
    if (health.auth !== 'Auth failed') health.auth='Authenticated';
    health.error='';
    return doc.data;
  }
  async function candles(key, day, from) {
    const tail = from ? joinKey(key) + '/' + day + '/' + from : 'intraday/' + joinKey(key);
    const data = await request('historical-candle/' + tail, key === INDEX ? 'index' : 'stocks');
    if (!Array.isArray(data.candles)) throw Error('No candles returned.');
    return data.candles;
  }
  async function snapshot(live) {
    const now = clock(),
      today = dateIST(now),
      target = cutoff(now);
    let schedule;
    if (live) {
      try {
        schedule = await once('session'+today, 900000,async()=>{
          const exchanges = await request('market/timings/'+today,'hours','v2');
          if (!Array.isArray(exchanges)) throw Error('Unavailable exchange schedule.');
          const hours = exchanges.filter(x=>x.exchange==='NSE').map(x=>({start:Number(x.start_time),end:Number(x.end_time)}));
          if (hours.some(h=>!Number.isSafeInteger(h.start) || !Number.isSafeInteger(h.end) || h.end<=h.start ||
              dateIST(h.start)!==today || dateIST(h.end-1)!==today)) throw Error('Invalid market timings.');
          hours.sort((a,b)=>a.start-b.start);
          setSession(today,hours);
          return hours;
        });
      } catch {
        if (health.auth==='Auth failed') throw Error('Authentication failed.');
        schedule=undefined;
      }
    }
    const history = await once('history' + today, 1800000, () => candles(INDEX, dateIST(now - DAY), dateIST(now - 27 * DAY)));
    let rows = history, forming;
    if (live && (schedule ? schedule.length>0 && now>=schedule[0].start : regular(Date.parse(today + 'T09:15:00+05:30')))) {
      const intraday = await once('index' + target, 3300, () => candles(INDEX));
      rows = history.concat(intraday);
      // The current REST row is visual only, even if fetching straddled a close.
      const current = intraday.filter(row => Date.parse(row[0]) === target);
      if (current.length) forming = clean(current, target + STEP)[0];
    }
    const bars = sessions(clean(rows, now), now);
    if (bars.length < 152) throw Error('Insufficient complete NIFTY history.');
    if (live || health.confirmed == null) {
      health.confirmed = bars.at(-1).t + STEP;
      health.candles = live && bars.at(-1).t + STEP === target ? 'Current' : 'Historical';
    }
    return { bars, forming, now: clock(), schedule };
  }
  const members = (day = dateIST(clock())) => once('roster' + day, 86400000, () => roster(day, dateIST(clock()), web));
  async function breadth(target) {
    const now = clock(),
      day = dateIST(target),
      today = dateIST(now);
    if (!regular(target - STEP) || dateIST(target - STEP) !== day) return measure(target, []);
    if (target > now || target < now - 28 * DAY) throw Error('Invalid breadth date.');
    const people = await members(day);
    if (people.length !== 50 || new Set(people.map(m => m.isin)).size !== 50) return measure(target, [], 'Need 50 unique NSE members.');
    // A single fetch per member and cutoff. Bound concurrency and pace requests below provider limits.
    const key = 'stocks' + day + (day === today ? target : '');
    const byStock = await once(key, day === today ? 2500 : 900000, async () => {
      const out = [];
      for (let i = 0; i < people.length; i += 8) {
        if (i) await pause(510);
        await Promise.all(
          people.slice(i, i + 8).map(async (m) => {
            try {
              const raw = await once('member' + m.isin + day + target, day === today ? 2500 : 900000, () => candles('NSE_EQ|' + m.isin, day, day === today ? undefined : day));
              const table = new Map(clean(raw, now, true).map((b) => [b.t, b]));
              if (table.has(target - STEP) && table.has(target - 2 * STEP)) cache.get('member' + m.isin + day + target).until = clock() + 300000;
              out.push({ name: m.name, table });
            } catch {
              /* a failed member is missing, never flat */
            }
          }),
        );
      }
      return out;
    });
    const result = measure(
      target,
      byStock.flatMap(({ name, table }) => {
        const last = table.get(target - STEP),
          prev = table.get(target - 2 * STEP);
        return last && prev ? [{ name, before: prev.c, close: last.c, vol: last.v, priorVol: prev.v, time: last.t }] : [];
      }),
    );
    result.list = people.map(m => {
      const found = result.list.find(x => x.name === m.name);
      const last = byStock.find(x => x.name === m.name)?.table.get(target - STEP);
      return { name: m.name, symbol: m.symbol || m.name, company: m.company || m.name, change: null,
        volume: last?.v ?? null, volumeChange: null, volumeUp: null, price: last?.c, time: last ? last.t + STEP : undefined, ...found };

    });
    return result;
  }
  return {
    snapshot: async live => { try { return await snapshot(live); } catch (e) { if (live || health.confirmed == null) health.candles = 'Unavailable'; throw e; } },
    breadth, members, connected: Boolean(token), status: () => ({ ...health }),
    validate: () => request('market-quote/ltp?instrument_key=' + encodeURIComponent(INDEX)),
    authorize: () => request('feed/market-data-feed/authorize'),
  };
}
