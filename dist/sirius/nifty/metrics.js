import { decodeForecast } from './live.js';
import { brand } from '../brand.js';
const visibleModel = (label)=>/kronos|chronos/i.test(label) ? brand.model : label || brand.model;
export function normalizeEntry(row) {
    return {
        ...row,
        id: row.id ?? 'nifty50:5m:' + row.mode + ':' + row.target,
        model: visibleModel(row.model),
        expired: isExpired(row)
    };
}
import { isExpired, dateIST } from './core.js';
export const mean = (a)=>a.length ? a.reduce((s, x)=>s + x, 0) / a.length : null;
function percentile(a, p) {
    const sorted = a.slice().sort((x, y)=>x - y);
    if (!sorted.length) return null;
    const at = (sorted.length - 1) * p, i = Math.floor(at);
    return sorted[i] + (sorted[Math.ceil(at)] - sorted[i]) * (at - i);
}
export function period(rows, range, start = '', end = '', now = Date.now()) {
    const ordered = rows.slice().sort((a, b)=>b.target - a.target);
    if (range === 'Today') return ordered.filter((r)=>dateIST(r.target) === dateIST(now));
    if (range === '5 sessions') {
        const dates = [
            ...new Set(ordered.map((r)=>dateIST(r.target)))
        ].slice(0, 5);
        return ordered.filter((r)=>dates.includes(dateIST(r.target)));
    }
    if (range === 'Custom') return ordered.filter((r)=>(!start || dateIST(r.target) >= start) && (!end || dateIST(r.target) <= end));
    return ordered.slice(0, Number(range) || ordered.length);
}
export function outcome(r) {
    if (r.expired) return 'Expired';
    if (r.actual == null) return 'Pending';
    const d = Math.sign(r.pred - r.prior) * Math.sign(r.actual - r.prior);
    return d === 0 ? 'Flat' : d > 0 ? 'Correct' : 'Incorrect';
}
export function metrics(rows) {
    const done = rows.filter((r)=>!r.expired && r.actual != null);
    const err = done.map((r)=>Math.abs(r.pred - r.actual));
    const mae = mean(err), base = mean(done.map((r)=>Math.abs(r.prior - r.actual)));
    const hits = done.filter((r)=>outcome(r) === 'Correct').length;
    const misses = done.filter((r)=>outcome(r) === 'Incorrect').length;
    const delays = rows.filter((r)=>!r.expired).flatMap((r)=>r.delay == null ? [] : [
            r.delay
        ]);
    return {
        actualFlat: done.filter((r)=>r.prior === r.actual).length,
        total: rows.length,
        done: done.length,
        pending: rows.filter((r)=>outcome(r) === 'Pending').length,
        expired: rows.filter((r)=>r.expired).length,
        hits,
        misses,
        flat: done.length - hits - misses,
        accuracy: hits + misses ? 100 * hits / (hits + misses) : null,
        mae,
        mape: mean(done.filter((r)=>r.actual !== 0).map((r)=>100 * Math.abs(r.pred - r.actual) / Math.abs(r.actual))),
        rmse: done.length ? Math.sqrt(mean(err.map((x)=>x * x))) : null,
        median: percentile(err, .5),
        max: err.length ? err.reduce((a, b)=>Math.max(a, b), 0) : null,
        base,
        skill: base && mae != null ? 100 * (1 - mae / base) : null,
        coverage: mean(done.map((r)=>r.actual >= r.lo && r.actual <= r.hi ? 100 : 0)),
        average: mean(delays),
        midpoint: percentile(delays, .5),
        p95: percentile(delays, .95)
    };
}
export const columns = [
    'Date IST',
    'Target IST',
    'Issued IST',
    'Delay s',
    'Reference',
    'Issue price',
    'Mean O',
    'H',
    'L',
    'C',
    'Median',
    'Actual O',
    'H',
    'L',
    'C',
    'Predicted',
    'Actual',
    'Abs error',
    'APE %',
    'Direction',
    'Covered',
    'Status',
    'Source',
    'Backend',
    'Confirmed ms',
    'Started ms',
    'Finished ms',
    'Published ms',
    'Target ms',
    'p10',
    'p90',
    'Inference ms',
    'Up share',
    'Down share',
    'Seed',
    'Model',
    'Mode',
    'Direction result',
    'Scoring state',
    'Movement',
    'Movement %',
    'Data delay s',
    'Total seconds',
    'Queue s',
    'Publication s',
    'Flat share',
    'Parameters',
    'Predicted date',
    'Final target IST',
    'Down path %',
    'Prediction ID',
    'Corrections'
];
const direction = (d)=>d > 0 ? 'Up' : d < 0 ? 'Down' : 'Flat';
export function cells(r, status) {
    const a = r.expired ? undefined : r.actual, error = a == null ? null : Math.abs(r.pred - a);
    return [
        dateIST(r.target),
        new Date(r.target + 19800000).toISOString().slice(11, 16),
        new Date(r.issued + 19800000).toISOString().slice(11, 23),
        r.mode === 'live' ? (r.issued - r.target) / 1000 : null,
        r.prior,
        r.publicationPrice,
        r.open,
        r.high,
        r.low,
        r.close,
        r.pred,
        r.actualOpen,
        r.actualHigh,
        r.actualLow,
        a,
        direction(r.pred - r.prior),
        a == null ? null : direction(a - r.prior),
        error,
        a ? error * 100 / Math.abs(a) : null,
        outcome(r),
        a == null ? null : a >= r.lo && a <= r.hi ? 'Yes' : 'No',
        status,
        r.source,
        r.backend,
        r.confirmedAt,
        r.started,
        r.finished,
        r.issued,
        r.target,
        r.lo,
        r.hi,
        r.latency,
        r.up,
        r.down,
        r.seed,
        visibleModel(r.model),
        r.mode,
        outcome(r),
        r.expired ? 'Expired' : a == null ? 'Pending' : 'Settled',
        r.pred - r.prior,
        (r.pred / r.prior - 1) * 100,
        r.confirmedAt == null ? null : (r.confirmedAt - r.target) / 1000,
        r.mode === 'live' ? (r.issued - r.target) / 1000 : null,
        r.started && r.confirmedAt ? (r.started - r.confirmedAt) / 1000 : null,
        r.finished ? (r.issued - r.finished) / 1000 : null,
        r.flat,
        JSON.stringify(r.settings),
        dateIST(r.target),
        new Date(r.target + 19800000 + 300000).toISOString().slice(11, 16),
        r.down == null ? null : r.down * 100,
        r.id,
        r.revisions?.length ?? 0
    ];
}
export function exportRows(rows, format, status) {
    rows = rows.map(normalizeEntry);
    if (format === 'json') return JSON.stringify(rows.map(({ snapshot: _, contextBars: __, ...r })=>({
            ...r,
            status: status(r),
            outcome: outcome(r)
        })), null, 2);
    const quote = (v)=>{
        const text = typeof v === 'string' && /^[=+@\\-]/.test(v) ? "'" + v : String(v ?? '');
        return '"' + text.replaceAll('"', '""') + '"';
    };
    return [
        columns,
        ...rows.map((r)=>cells(r, status(r)))
    ].map((row)=>row.map(quote).join(',')).join('\r\n');
}
export function publicationScores(rows, original) {
    const eligible = rows.filter((r)=>!r.expired && r.actual != null && r.publicationPrice != null);
    const products = eligible.map((r)=>(r.pred - (original ? r.prior : r.publicationPrice)) * (r.actual - r.publicationPrice));
    const hits = products.filter((x)=>x > 0).length;
    const n = products.filter((x)=>x !== 0).length;
    return {
        hits,
        n,
        accuracy: n ? 100 * hits / n : null
    };
}
export function validateBackup(text, mode) {
    const doc = JSON.parse(text);
    const rows = Array.isArray(doc) ? doc : doc?.version === 2 && doc.mode === mode ? doc.entries : null;
    if (!Array.isArray(rows) || rows.length > 100000) throw Error('Invalid backup');
    const targets = new Set();
    return rows.map((r)=>{
        if (r?.mode !== mode || targets.has(r.target) || !Number.isSafeInteger(r.target) || r.target % 300000 !== 0 || !Number.isSafeInteger(r.issued) || mode === 'live' && r.issued < r.target || ![
            r.prior,
            r.pred,
            r.lo,
            r.hi
        ].every((x)=>Number.isFinite(x) && x > 0) || r.lo > r.hi || r.actual != null && !(Number.isFinite(r.actual) && r.actual > 0) || r.snapshot && !decodeForecast(r.snapshot, r)) throw Error('Invalid forecast');
        if (typeof r.model !== 'string' || r.model.length > 100 || !Number.isFinite(r.up) || r.up < 0 || r.up > 1 || !Number.isFinite(r.latency) || r.revisions != null && !Array.isArray(r.revisions)) throw Error('Invalid details');
        if (r.snapshot) {
            const parsed = JSON.parse(r.snapshot);
            parsed.f.model = 'kronos:base';
            parsed.f.label = brand.model;
            r.snapshot = JSON.stringify(parsed);
        }
        targets.add(r.target);
        return normalizeEntry({
            ...r,
            id: undefined
        });
    });
}
