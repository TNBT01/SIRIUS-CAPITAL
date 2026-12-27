import { brand } from '../brand.js';
import { cutoff, regular, STEP } from './core.js';
export function clock(now, step = STEP, origin = 0) {
    const start = origin + Math.floor((now - origin) / step) * step;
    const end = start + step;
    const seconds = Math.max(0, Math.ceil((end - now) / 1000));
    const pad = (x)=>String(x).padStart(2, '0');
    return {
        start,
        end,
        seconds,
        text: (seconds >= 3600 ? pad(Math.floor(seconds / 3600)) + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60),
        tone: seconds <= 10 ? 'urgent' : seconds <= 60 ? 'soon' : ''
    };
}
export class ExchangeClock {
    offset = 0;
    sync(server, sent, received) {
        if (Number.isFinite(server) && received >= sent && received - sent < 5000) this.offset = server - (received + sent) / 2;
    }
    now() {
        return Date.now() + this.offset;
    }
}
export class Forming {
    bar;
    partial = true;
    time = 0;
    recover(c, now) {
        if (!regular(c.t) || c.t !== cutoff(now) || ![
            c.o,
            c.h,
            c.l,
            c.c
        ].every((p)=>Number.isFinite(p) && p > 0) || c.h < Math.max(c.o, c.c) || c.l > Math.min(c.o, c.c)) return;
        const old = this.bar;
        this.bar = old?.t === c.t ? {
            ...c,
            h: Math.max(old.h, c.h),
            l: Math.min(old.l, c.l),
            c: this.time >= c.t ? old.c : c.c
        } : {
            ...c
        };
        this.partial = false;
    }
    envelope(feed) {
        const c = this.bar;
        if (!c || c.t !== feed.t || feed.time !== this.time || feed.c !== c.c || ![
            feed.o,
            feed.h,
            feed.l
        ].every((p)=>Number.isFinite(p) && p > 0) || feed.l > Math.min(feed.o, feed.c) || feed.h < Math.max(feed.o, feed.c)) return;
        if (this.partial && this.firstTick === feed.time) c.o = feed.o;
        c.h = Math.max(c.h, feed.h);
        c.l = Math.min(c.l, feed.l);
    }
    firstTick = 0;
    tick(price, time, now) {
        const t = cutoff(time);
        if (!regular(t) || t !== cutoff(now) || time < this.time || time === this.time && price === this.bar?.c || time > now + 5000 || now - time > 30000 || !Number.isFinite(price) || price <= 0) return false;
        this.time = time;
        if (this.bar?.t !== t) {
            this.partial = true;
            this.firstTick = time;
            this.bar = {
                t,
                o: price,
                h: price,
                l: price,
                c: price,
                v: 0,
                a: 0
            };
        } else {
            this.bar.h = Math.max(this.bar.h, price);
            this.bar.l = Math.min(this.bar.l, price);
            this.bar.c = price;
        }
        return true;
    }
}
export function timing(target, issued, thresholds) {
    const delay = (issued - target) / 1000;
    if (issued >= target + STEP) return 'Expired';
    if (delay > thresholds[1]) return 'Late';
    return delay > thresholds[0] ? 'Delayed' : 'On time';
}
export function encodeForecast(value) {
    return JSON.stringify(value, (_, v)=>v instanceof Float32Array || v instanceof Float64Array ? Array.from(v) : v);
}
export function decodeForecast(raw, entry) {
    const parsed = JSON.parse(raw);
    if (parsed?.issued !== entry.issued || parsed.f?.times?.length !== 1 || parsed.f.times[0] !== entry.target || parsed.f.anchor.t !== entry.target - STEP || parsed.f.anchor.c !== entry.prior) return null;
    const f = parsed.f;
    if (f.label != null) f.label = brand.model;
    if (f.model != null) f.model = 'kronos:base';
    if (f.family != null) f.family = 'kronos';
    f.q = f.q.map((q)=>Float64Array.from(q));
    f.paths = f.paths?.map((p)=>Float32Array.from(p));
    return f.q[f.median][0] === entry.pred ? f : null;
}
function database() {
    return new Promise((resolve, reject)=>{
        const open = indexedDB.open('sirius-forecast-1', 2);
        open.onupgradeneeded = (event)=>{
            if (event.oldVersion < 1) open.result.createObjectStore('issued');
            open.result.createObjectStore('results');
        };
        open.onblocked = ()=>reject(Error('Close older history tabs.'));
        open.onerror = ()=>reject(open.error);
        open.onsuccess = ()=>{
            open.result.onversionchange = ()=>open.result.close();
            resolve(open.result);
        };
    });
}
export async function mergeArchive(key, entries, restore = false) {
    const db = await database();
    try {
        const tx = db.transaction([
            'issued',
            'results'
        ], 'readwrite', {
            durability: 'strict'
        });
        const issued = tx.objectStore('issued'), results = tx.objectStore('results');
        const complete = new Promise((resolve, reject)=>{
            tx.oncomplete = ()=>resolve();
            tx.onabort = ()=>reject(tx.error);
        });
        const found = new Map();
        const submitted = new Set();
        for (const entry of entries){
            if (submitted.has(entry.target)) continue;
            submitted.add(entry.target);
            const id = key + ':' + entry.target;
            const previous = issued.get(id);
            previous.onsuccess = ()=>{
                const { actual, actualOpen, actualHigh, actualLow, actualVolume, revisions, breadth, breadthAt, ...original } = entry;
                if (!previous.result) issued.add(original, id);
                const row = previous.result ?? original;
                const existing = results.get(id);
                existing.onsuccess = ()=>{
                    let outcome = existing.result ?? {};
                    if (row.issued === entry.issued && actual != null && (outcome.actual == null || !restore && (revisions?.length ?? 0) > (outcome.revisions?.length ?? 0))) {
                        outcome = {
                            ...outcome,
                            actual,
                            actualOpen,
                            actualHigh,
                            actualLow,
                            actualVolume,
                            revisions
                        };
                        results.put(outcome, id);
                    }
                    const merged = {
                        ...row,
                        ...outcome
                    };
                    if (row.issued === entry.issued && breadth && !merged.breadth) {
                        merged.breadth = breadth;
                        merged.breadthAt = breadthAt;
                    }
                    if (merged.breadth && !row.breadth) results.put({
                        ...outcome,
                        breadth: merged.breadth,
                        breadthAt: merged.breadthAt
                    }, id);
                    found.set(row.target, merged);
                };
            };
        }
        if (restore) {
            const range = IDBKeyRange.bound(key + ':', key + ':\uffff');
            const cursor = issued.openCursor(range);
            cursor.onsuccess = ()=>{
                const c = cursor.result;
                if (!c) return;
                const row = c.value;
                const id = c.key;
                const result = results.get(id);
                result.onsuccess = ()=>found.set(row.target, {
                        ...row,
                        ...result.result
                    });
                c.continue();
            };
        }
        await complete;
        return [
            ...found.values()
        ].sort((a, b)=>b.target - a.target);
    } finally{
        db.close();
    }
}
export async function archive(key, row) {
    return (await mergeArchive(key, [
        row
    ]))[0];
}
export async function archived(key, target) {
    const db = await database();
    try {
        const tx = db.transaction([
            'issued',
            'results'
        ]);
        const id = key + ':' + target;
        const entry = tx.objectStore('issued').get(id);
        const result = tx.objectStore('results').get(id);
        return await new Promise((resolve, reject)=>{
            tx.oncomplete = ()=>resolve(entry.result && {
                    ...entry.result,
                    ...result.result
                });
            tx.onabort = ()=>reject(tx.error);
        });
    } finally{
        db.close();
    }
}
