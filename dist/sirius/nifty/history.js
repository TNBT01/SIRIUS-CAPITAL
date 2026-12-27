import { brand, filename } from '../brand.js';
import { archived, mergeArchive } from './live.js';
import { normalizeEntry, validateBackup, publicationScores } from './metrics.js';
import { h, download } from '../ui/dom.js';
import { byBreadth } from './core.js';
import { cells, columns, exportRows, metrics, outcome, period } from './metrics.js';
import { timing } from './live.js';
export const thresholds = [
    10,
    60
];
try {
    const pair = JSON.parse(localStorage.getItem('sirius-delay') ?? 'null');
    if (pair?.length === 2 && pair.every(Number.isFinite) && pair[0] >= 0 && pair[0] < pair[1] && pair[1] < 300) thresholds.splice(0, 2, ...pair);
} catch  {}
const fmt = (x)=>x == null ? '-' : x.toFixed(2);
const button = (text, onclick)=>h('button', {
        class: 'btn small',
        onclick
    }, text);
const select = (label, options, onchange)=>h('select', {
        'aria-label': label,
        onchange
    }, ...options.map((x)=>h('option', {}, x)));
function graph(title, values, comparison = []) {
    const canvas = h('canvas', {
        width: 440,
        height: 100,
        role: 'img',
        'aria-label': title
    });
    const g = canvas.getContext('2d');
    const lo = Math.min(...values, ...comparison), hi = Math.max(...values, ...comparison);
    g.font = '18px system-ui';
    g.fillStyle = '#909bad';
    if (!values.length) g.fillText('Awaiting observations', 6, 56);
    else {
        g.fillText(fmt(hi), 4, 20);
        g.fillText(fmt(lo), 4, 96);
        [
            values,
            comparison
        ].forEach((series, k)=>{
            g.strokeStyle = k ? '#e9a33a' : '#28b9da';
            g.lineWidth = 3;
            g.beginPath();
            series.forEach((v, i)=>{
                const x = 112 + 320 * i / Math.max(1, series.length - 1), y = 92 - 84 * (v - lo) / (hi - lo || 1);
                if (title.startsWith('Distribution')) {
                    g.moveTo(x, 98);
                    g.lineWidth = 20;
                }
                g.lineTo(x, y);
                if (series.length === 1) g.lineTo(x + 4, y);
            });
            g.stroke();
        });
    }
    return h('div', {}, title, canvas);
}
export function dashboard(rows, name) {
    const s = metrics(rows);
    const done = rows.filter((r)=>!r.expired && r.actual != null).sort((a, b)=>a.target - b.target);
    const windows = done.map((_, i)=>metrics(done.slice(Math.max(0, i - 19), i + 1)));
    const errors = done.map((r)=>Math.abs(r.pred - r.actual));
    const max = s.max || 1;
    const bins = Array(10).fill(0);
    for (const x of errors)bins[Math.min(9, Math.floor(10 * x / max))]++;
    const items = {
        Total: s.total,
        Completed: s.done,
        Pending: s.pending,
        Expired: s.expired,
        Correct: s.hits,
        Incorrect: s.misses,
        'Flat / tie': s.flat,
        'Direction %': fmt(s.accuracy),
        MAE: fmt(s.mae),
        'MAPE %': fmt(s.mape),
        RMSE: fmt(s.rmse),
        'Median AE': fmt(s.median),
        'Max AE': fmt(s.max),
        'Coverage %': fmt(s.coverage),
        'No change MAE': fmt(s.base),
        'Skill %': fmt(s.skill),
        ...rows.some((r)=>r.delay != null) ? {
            'Mean delay (s)': fmt(s.average),
            'Median (s)': fmt(s.midpoint),
            'p95 (s)': fmt(s.p95)
        } : {}
    };
    return h('section', {
        class: 'sc-analysis',
        title: 'Compare predicted and settled close against the previous confirmed close. Flat directions are excluded.'
    }, h('b', {}, name), h('div', {
        class: 'sc-values'
    }, ...Object.entries(items).map(([key, val])=>h('div', {}, key, h('strong', {}, val)))), h('small', {}, (s.done < 30 ? 'Small sample. ' : '') + 'Flat directions excluded from hit rate. Expired forecasts excluded from scoring. Path shares describe samples.'), h('div', {
        class: 'sc-graphs'
    }, graph('Rolling 20 accuracy %', windows.flatMap((w)=>w.accuracy == null ? [] : [
            w.accuracy
        ])), graph('Rolling 20 MAE', windows.map((w)=>w.mae)), graph('Absolute error / baseline (amber)', errors, done.map((r)=>Math.abs(r.prior - r.actual))), graph('Median / actual (amber)', done.map((r)=>r.pred), done.map((r)=>r.actual)), graph('Distribution | 0 to ' + fmt(s.max) + ' pts', done.length ? bins : []), graph('Rolling 20 coverage %', windows.map((w)=>w.coverage)), rows.some((r)=>r.delay != null) ? graph('Publication delay (s)', rows.slice().reverse().flatMap((r)=>r.delay == null ? [] : [
            r.delay
        ])) : null));
}
function controls(update) {
    const from = h('input', {
        type: 'date',
        'aria-label': 'From IST',
        onchange: update
    });
    const to = h('input', {
        type: 'date',
        'aria-label': 'To IST',
        onchange: update
    });
    const range = select('Evaluation period', [
        'All',
        '20',
        '40',
        '100',
        'Today',
        '5 sessions',
        'Custom'
    ], update);
    const dates = h('span', {
        hidden: true
    }, from, to);
    return {
        node: h('div', {
            class: 'sc-filters'
        }, 'Period', range, dates),
        apply (entries) {
            dates.hidden = range.value !== 'Custom';
            return period(entries, range.value, from.value, to.value);
        }
    };
}
export function backtestView(rows) {
    const box = h('div');
    const filters = controls(()=>box.replaceChildren(dashboard(filters.apply(rows), brand.backtest + ' | One-step targets')));
    box.append(dashboard(rows, brand.backtest + ' | One-step targets'));
    return h('div', {}, filters.node, box);
}
export function historyView(el, mode, review) {
    let rows = [], page = 0, saved = true, missed = [];
    const reset = ()=>{
        page = 0;
        paint();
    };
    const filters = controls(reset);
    const query = h('input', {
        type: 'search',
        placeholder: 'Date, time or model',
        'aria-label': 'Search forecasts',
        oninput: reset
    });
    const result = select('Direction', [
        'All outcomes',
        'Correct',
        'Incorrect',
        'Pending',
        'Flat',
        'Expired'
    ], reset);
    const delay = select('Latency', [
        'All timings',
        'On time',
        'Delayed',
        'Late',
        'Expired'
    ], reset);
    const instrument = select('Instrument', [
        'NIFTY 50'
    ], reset);
    instrument.title = 'Current instrument';
    instrument.disabled = true;
    const origin = select('Source', [
        'All issues',
        'Automatic',
        'Manual'
    ], reset);
    const sort = select('Order', [
        'Newest',
        'Oldest',
        'Error',
        'Latency'
    ], reset);
    const status = (r)=>mode === 'live' ? timing(r.target, r.issued, thresholds) : 'Historical';
    const limits = thresholds.map((value, i)=>h('input', {
            type: 'number',
            min: 0,
            max: 299,
            value,
            'aria-label': i ? 'Late after seconds' : 'Delayed after seconds'
        }));
    const apply = button('Apply seconds', ()=>{
        const values = limits.map((x)=>x.valueAsNumber);
        if (!values.every(Number.isFinite) || values[0] < 0 || values[1] <= values[0] || values[1] >= 300) return alert('Use increasing limits from 0 to 299 seconds.');
        thresholds.splice(0, 2, ...values);
        try {
            localStorage.setItem('sirius-delay', JSON.stringify(values));
        } catch  {
            saved = false;
        }
        reset();
    });
    const capacity = h('small');
    void navigator.storage?.estimate?.().then(({ usage, quota })=>{
        if (quota) capacity.textContent = 'Storage ' + ((usage ?? 0) / 1048576).toFixed(1) + ' / ' + Math.floor(quota / 1048576) + ' MiB';
    }).catch(()=>{});
    const restore = h('input', {
        type: 'file',
        accept: '.json',
        'aria-label': 'Restore prediction history',
        hidden: true
    });
    restore.onchange = async ()=>{
        const file = restore.files?.[0];
        restore.value = '';
        if (!file) return;
        try {
            if (file.size > 100000000) throw Error();
            const entries = validateBackup(await file.text(), mode);
            if (!confirm('Import ' + entries.length + ' records? Existing predictions take precedence.')) return;
            const key = 'sirius-base-1-' + mode;
            if (mode !== 'live') await mergeArchive(key, [
                ...rows,
                ...entries
            ]);
            const restored = mode === 'live' ? await mergeArchive(key, [
                ...rows,
                ...entries
            ], true) : [
                ...new Map([
                    ...entries,
                    ...rows
                ].map((r)=>[
                        r.target,
                        r
                    ])).values()
            ].sort((a, b)=>b.target - a.target);
            localStorage.setItem(key, JSON.stringify(restored, (k, v)=>k === 'snapshot' || k === 'contextBars' ? undefined : v));
            location.reload();
        } catch  {
            alert('Unable to restore. Check mode, file format and available space.');
        }
    };
    const content = h('div');
    let filtered = [];
    const backup = async ()=>{
        try {
            const key = 'sirius-base-1-' + mode;
            const full = mode === 'live' ? await mergeArchive(key, rows, true) : await Promise.all(rows.map(async (row)=>{
                const original = row.snapshot ? row : await archived(key, row.target);
                return {
                    ...original,
                    ...row
                };
            }));
            const file = JSON.stringify({
                version: 2,
                mode,
                entries: full.map(normalizeEntry)
            }, (k, v)=>{
                if (k !== 'snapshot' || typeof v !== 'string') return v;
                const { issued, f } = JSON.parse(v);
                return JSON.stringify({
                    issued,
                    f: {
                        ...f,
                        label: brand.model,
                        model: brand.model,
                        family: 'base'
                    }
                });
            });
            download(filename + '-' + mode + '-backup.json', file, 'application/json');
        } catch  {
            alert('Unable to create a full backup. Use JSON to save the table.');
        }
    };
    const save = (ext)=>download(filename + '-' + mode + '.' + ext, exportRows(filtered, ext, status), ext === 'csv' ? 'text/csv' : 'application/json');
    el.replaceChildren(h('div', {
        class: 'sc-history-head'
    }, h('b', {}, mode === 'live' ? brand.history + ' | NIFTY 50' : brand.history + ' | ' + mode + ' | NIFTY 50'), button('CSV', ()=>save('csv')), button('JSON', ()=>save('json')), capacity, button('Backup', ()=>void backup()), button('Restore', ()=>restore.click()), restore), filters.node, h('div', {
        class: 'sc-filters'
    }, query, instrument, mode === 'live' ? origin : null, result, mode === 'live' ? delay : null, sort), mode === 'live' ? h('details', {}, h('summary', {}, 'Latency thresholds'), h('div', {
        class: 'sc-filters'
    }, 'Delayed after', limits[0], 'Late after', limits[1], apply)) : '', content);
    function paint() {
        filtered = filters.apply(rows.filter((row)=>!origin.selectedIndex || row.source === origin.value.toLowerCase())).filter((r)=>(!query.value || [
                r.model,
                ...cells(r, status(r)).slice(0, 3)
            ].join(' ').toLowerCase().includes(query.value.toLowerCase())) && (!result.selectedIndex || outcome(r) === result.value) && (!delay.selectedIndex || status(r) === delay.value));
        if (sort.value === 'Oldest') filtered.reverse();
        if (sort.value === 'Error') filtered.sort((a, b)=>Math.abs((b.actual ?? b.pred) - b.pred) - Math.abs((a.actual ?? a.pred) - a.pred));
        if (sort.value === 'Latency') filtered.sort((a, b)=>b.issued - b.target - (a.issued - a.target));
        const total = Math.max(1, Math.ceil(filtered.length / 20));
        page = Math.min(page, total - 1);
        const table = h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Chart'), ...columns.map((x)=>h('th', {}, x)))));
        const body = h('tbody');
        for (const r of filtered.slice(page * 20, page * 20 + 20)){
            body.append(h('tr', {
                class: 'clickable',
                onclick: ()=>review(r)
            }, h('td', {}, h('button', {
                class: 'btn small'
            }, 'Review')), ...cells(r, status(r)).map((x)=>h('td', {}, typeof x === 'number' ? fmt(x) : x ?? '-'))));
        }
        table.append(body);
        const data = filtered.map((r)=>({
                ...r,
                delay: mode === 'live' ? (r.issued - r.target) / 1000 : undefined
            }));
        const inference = metrics(data.filter((r)=>!r.expired).map((r)=>({
                ...r,
                delay: r.latency / 1000
            })));
        const groups = byBreadth(filtered, thresholds[1]);
        const summary = metrics(data);
        const diagnostic = h('div', {
            class: 'sc-analysis'
        }, h('b', {}, brand.analytics + ' | Data quality | ' + missed.length + ' missed targets'), missed.length ? h('details', {}, h('summary', {}, 'Missed IST targets'), h('p', {}, missed.map((t)=>new Date(t + 19800000).toISOString().slice(0, 16).replace('T', ' ')).join(', '))) : '', h('p', {}, 'Target publication ' + filtered.filter((r)=>!r.expired).length + ' | Quote at issue ' + filtered.filter((r)=>r.publicationPrice != null).length + ' | Coverage excludes pending and expired targets.'), !saved ? h('b', {}, 'Local save failed. Export this session.') : null);
        diagnostic.title = String(summary.total) + ' observations';
        const official = mode === 'live' ? data.filter((x)=>x.source === 'automatic') : data;
        const benchmark = official.filter((r)=>status(r) === timing(r.target, r.target, thresholds));
        const fromQuote = publicationScores(data, false), retained = publicationScores(data, true);
        const available = data.filter((r)=>!r.expired).length;
        const coverage = available + missed.length;
        content.replaceChildren(diagnostic, h('p', {}, 'Generation time in seconds | Mean ' + fmt(inference.average) + ' | Median ' + fmt(inference.midpoint) + ' | P95 ' + fmt(inference.p95)), h('p', {}, 'Missing forecasts ' + missed.length + ' | Published before close ' + (coverage ? fmt(100 * available / coverage) + '%' : '-') + ' | Flat candles ' + summary.actualFlat), h('p', {
            title: 'Both directions use the last fresh price at publication. Only forecasts with a recorded quote and a confirmed close qualify.'
        }, 'Remaining movement at issue ' + fromQuote.hits + '/' + fromQuote.n + ' (' + fmt(fromQuote.accuracy) + '%)'), h('p', {
            title: 'Keep the original forecast direction from the prior close. Compare it with the subsequent move from the publication price to the confirmed close.'
        }, 'Original signal after issue ' + retained.hits + '/' + retained.n + ' (' + fmt(retained.accuracy) + '%)'), mode === 'live' ? dashboard(benchmark, 'Automatic on-time benchmark') : '', dashboard(data, 'All eligible | Median forecast and actual close relative to previous confirmed close'), h('div', {
            class: 'sc-history-head'
        }, button('Previous', ()=>{
            page = Math.max(0, page - 1);
            paint();
        }), page + 1 + ' / ' + total + ' | ' + filtered.length + ' records', button('Next', ()=>{
            page++;
            paint();
        }), saved ? 'Saved locally' : 'Storage unavailable | Export this session'), h('div', {
            class: 'table-wrap'
        }, table), ...mode === 'live' ? [
            'automatic',
            'manual'
        ].map((name)=>{
            const subset = data.filter((r)=>r.source === name);
            return h('details', {}, h('summary', {}, name + ' (' + subset.length + ')'), dashboard(subset, name));
        }) : [], ...[
            'On time',
            'Delayed',
            'Late'
        ].flatMap((label)=>{
            const subset = data.filter((r)=>status(r) === label);
            return subset.length ? [
                h('details', {}, h('summary', {}, label + ' (' + subset.length + ')'), dashboard(subset, label))
            ] : [];
        }), h('p', {
            class: 'hint'
        }, 'Confirmed breadth | Agree ' + groups.agree.hits + '/' + groups.agree.n + ' | Conflict ' + groups.conflict.hits + '/' + groups.conflict.n + ' | Complete, timely pairs only | Missed ' + missed.length));
    }
    let previous = [], pending = 0;
    return (entries, ok, gaps)=>{
        rows = entries;
        saved = ok;
        missed = gaps;
        const signature = [
            mode,
            ok,
            gaps.length,
            gaps[0],
            entries.length,
            entries[0]?.issued,
            entries[0]?.breadthAt,
            entries[1]?.breadthAt,
            entries.reduce((n, r)=>n + (r.revisions?.length ?? 0) + Number(r.actual != null), 0)
        ];
        if (previous.every((v, i)=>v === signature[i]) && previous.length === signature.length) return;
        previous = signature;
        if (!pending) pending = requestAnimationFrame(()=>{
            pending = 0;
            paint();
        });
    };
}
