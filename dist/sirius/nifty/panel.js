import { StockTable } from './stocks.js';
import { summarize } from '../forecast.js';
import { $, download, fmtPrice, h } from '../ui/dom.js';
import { STEP, IST, agreement, attachBreadth, byBreadth, cutoff, dateIST, hm, measure, practice, record, regular, settle, slot, stats, validTarget } from './core.js';
const tag = (label, main, sub, tone = '')=>h('div', {
        class: 'sc-metric'
    }, h('small', {}, label), h('strong', {
        class: tone
    }, main), h('span', {}, sub));
const btn = (label, click, cl = '')=>h('button', {
        type: 'button',
        class: 'btn small ' + cl,
        onclick: click
    }, label);
const sign = (x)=>x > 0 ? 'Up' : x < 0 ? 'Down' : 'Flat';
const price = (n)=>n === undefined ? '—' : fmtPrice(n);
const time = (n)=>new Date(n + IST).toISOString().slice(11, 19);
const names = {
    demo: 'Practice',
    replay: 'Upstox replay',
    live: 'Upstox live'
};
const modeKeys = [
    'demo',
    'replay',
    'live'
];
async function api(path) {
    const res = await fetch('/api/' + path, {
        cache: 'no-store',
        signal: AbortSignal.timeout(45000)
    });
    if (!res.headers.get('content-type')?.includes('application/json')) throw Error('Start the local server using PRIVATE.cmd for Upstox.');
    const body = await res.json();
    if (!res.ok) throw Error(body.error || 'Upstox connection failed.');
    return body;
}
function read(key, otherwise) {
    try {
        const obj = JSON.parse(localStorage.getItem(key) ?? 'null');
        return Array.isArray(obj) ? obj : otherwise;
    } catch  {
        return otherwise;
    }
}
export class NiftyPanel {
    hooks;
    mode = 'demo';
    active = false;
    target = 0;
    lastTick = 0;
    lastClose = 0;
    liveEnabled = true;
    seq = 0;
    pool = [];
    view = [];
    demo;
    cursor = 0;
    timer;
    heartbeat;
    stream;
    status = '';
    stock;
    stockAt;
    stockCutoff = 0;
    breadthTimer;
    stockTable;
    quotes = [];
    feed;
    candlesReady = false;
    haveHistory = false;
    ledger = [];
    missed = [];
    saved = true;
    lastAttempt = 0;
    tickInfo = '';
    windowStart = 0;
    lastCheck = 0;
    constructor(hooks){
        this.hooks = hooks;
    }
    get key() {
        return 'sirius-base-1-' + this.mode;
    }
    get live() {
        return this.mode === 'live';
    }
    get current() {
        return this.ledger.find((e)=>e.target === this.target);
    }
    get canRun() {
        return this.active && (!this.live || this.liveEnabled && this.candlesReady && this.feed?.state !== 'Market closed') && !!this.target && !this.current && validTarget(this.view, this.target, Date.now(), this.live);
    }
    close() {
        this.seq++;
        this.active = false;
        clearTimeout(this.timer);
        clearTimeout(this.breadthTimer);
        clearInterval(this.heartbeat);
        this.stream?.close();
        this.stream = undefined;
        this.target = 0;
        this.stock = undefined;
        this.stockAt = undefined;
        this.stockCutoff = 0;
        this.quotes = [];
        this.feed = undefined;
        this.candlesReady = false;
        this.stockTable = undefined;
        this.pool = [];
        this.view = [];
        this.tickInfo = '';
        this.saved = true;
        this.lastTick = 0;
        this.lastAttempt = 0;
        this.lastCheck = 0;
        $('sc-panel').hidden = true;
        $('sc-history-tab').hidden = true;
    }
    restore() {
        const entry = this.current;
        if (!entry) return null;
        try {
            const raw = JSON.parse(localStorage.getItem(this.key + '-chart') ?? 'null');
            if (!raw || raw.issued !== entry.issued) return null;
            const f = raw.f;
            if (f.times.length !== 1 || f.times[0] !== entry.target || f.anchor.t !== entry.target - STEP || f.anchor.c !== entry.prior) return null;
            f.q = f.q.map((q)=>Float64Array.from(q));
            f.paths = f.paths?.map((p)=>Float32Array.from(p));
            if (summarize(f).endMedian !== entry.pred) return null;
            return f;
        } catch  {
            return null;
        }
    }
    save() {
        try {
            localStorage.setItem(this.key, JSON.stringify(this.ledger));
            localStorage.setItem(this.key + '-missed', JSON.stringify(this.missed));
        } catch  {
            this.saved = false;
        }
    }
    loadHistory() {
        if (this.haveHistory) return;
        this.ledger = read(this.key, []);
        this.missed = read(this.key + '-missed', []);
        this.haveHistory = true;
    }
    async open(mode, liveEnabled) {
        this.close();
        this.active = true;
        this.mode = mode;
        this.liveEnabled = liveEnabled;
        this.ledger = [];
        this.missed = [];
        this.haveHistory = false;
        this.loadHistory();
        this.status = 'Loading completed candles…';
        this.windowStart = cutoff(Date.now());
        $('sc-panel').hidden = false;
        $('sc-history-tab').hidden = false;
        $('sc-switch').replaceChildren(...modeKeys.map((m)=>{
            const b = btn(names[m], ()=>this.hooks.change(m));
            b.setAttribute('aria-pressed', String(mode === m));
            return b;
        }));
        this.render();
        const seq = this.seq;
        if (this.live) {
            this.connect();
            await this.refresh(seq);
            return;
        }
        try {
            if (mode === 'demo') {
                this.demo ??= practice();
                this.pool = this.demo.bars;
            } else {
                const response = await api('candles?mode=replay');
                if (seq !== this.seq) return;
                this.pool = response.bars;
            }
            if (seq !== this.seq) return;
            this.loadHistory();
            const last = this.pool.at(-1);
            if (!last || slot(last.t) !== 74 || this.pool.length < 225) throw Error('No complete session available for replay.');
            this.cursor = this.pool.length - 75 + 12;
            while(this.cursor < this.pool.length - 1 && this.ledger.some((x)=>x.target === this.pool[this.cursor].t && x.actual !== undefined))this.cursor++;
            this.select(true);
            if (this.current?.actual !== undefined) this.reveal();
        } catch (e) {
            if (seq === this.seq) {
                this.status = e.message;
                this.render();
            }
        }
    }
    select(fit = false) {
        this.target = this.pool[this.cursor].t;
        this.stockCutoff = this.target;
        this.view = this.pool.slice(0, this.cursor);
        this.status = this.mode === 'demo' ? 'Practice · Fictional prices and stocks' : 'Private historical candles · Previous complete session';
        this.stock = undefined;
        this.stockAt = undefined;
        this.hooks.bars(this.view, true, fit);
        this.render();
        void this.breadth();
    }
    reveal() {
        const row = this.current;
        if (!row || this.pool[this.cursor]?.t !== row.target) return;
        this.view = this.pool.slice(0, this.cursor + 1);
        if (settle(this.ledger, this.view)) this.save();
        this.hooks.bars(this.view, false, false);
        this.render();
    }
    async breadth() {
        const target = this.stockCutoff, seq = this.seq;
        if (!target) return;
        let value;
        try {
            value = this.mode === 'demo' ? this.demo.breadth.get(target) : await api('breadth?target=' + target);
        } catch (e) {
            value = measure(target, [], e.message);
        }
        if (seq !== this.seq || this.stockCutoff !== target || value?.target !== target) return;
        if (this.stock?.target === target && this.stock.missing < value.missing) return;
        this.stock = value;
        this.stockAt = Date.now();
        const row = this.current;
        if (attachBreadth(row, value, this.stockAt)) this.save();
        if (this.live && this.liveEnabled && value.missing && Date.now() < target + 60000) {
            clearTimeout(this.breadthTimer);
            this.breadthTimer = window.setTimeout(()=>{
                if (seq === this.seq && this.stockCutoff === target) void this.breadth();
            }, 3500);
        }
        this.render();
    }
    compact() {
        if (!this.stock) return;
        const { list: _, ...info } = this.stock;
        return info;
    }
    showConnection() {
        const el = $('sc-connection');
        if (!this.live) {
            el.textContent = this.mode === 'demo' ? 'Practice | Fictional prices and members' : 'Replay | Historical data only';
            return;
        }
        if (!this.liveEnabled) {
            el.textContent = 'Live updates paused';
            return;
        }
        const f = this.feed;
        el.textContent = f ? f.state + ' | Broker: ' + f.auth + ' | Index: ' + f.index + (f.indexTime ? ' ' + time(f.indexTime) + ' IST (' + Math.max(0, Math.floor((Date.now() - f.indexTime) / 1000)) + 's old)' : '') + (f.feedTime ? ' | Feed ' + time(f.feedTime) + ' IST' : '') + ' | Stocks: ' + f.fresh + '/50 fresh, ' + f.stale + ' stale, ' + f.missing + ' missing' + ' | Confirmed candles: ' + f.candles + (f.confirmed ? ' ' + time(f.confirmed) + ' IST' : '') + ' | Freshness limit 30s' + (f.error ? ' | ' + f.error : '') + (this.candlesReady && f.index !== 'Live' ? ' | Forecast uses confirmed REST candles' : '') : 'Connecting | Awaiting broker status';
    }
    connect() {
        if (this.stream || !this.liveEnabled) return;
        const stream = this.stream = new EventSource('/api/ticks');
        const seq = this.seq;
        const apply = (f)=>{
            if (seq !== this.seq || stream !== this.stream) return;
            this.feed = f;
            this.showConnection();
            this.hooks.sync();
        };
        const check = async ()=>{
            try {
                apply(await api('status'));
            } catch  {
                if (seq === this.seq && stream === this.stream) $('sc-connection').textContent = 'Connection unavailable. Retry locally.';
            }
        };
        stream.onmessage = (ev)=>{
            if (stream !== this.stream) return;
            const data = JSON.parse(ev.data);
            apply(data.status);
            this.quotes = data.stocks;
            const q = data.index;
            if (q?.time && data.status.index === 'Live' && Number.isFinite(q.price) && q.time >= this.lastTick && Math.abs(q.time - Date.now()) <= 30000) {
                this.lastTick = q.time;
                this.tickInfo = 'Live quote | ' + time(q.time) + ' IST';
                this.hooks.quote(q.price, q.time);
            } else {
                this.tickInfo = q?.time ? data.status.index + ' | ' + time(q.time) + ' IST' : 'Waiting for index quote';
            }
            $('sc-tick').textContent = this.tickInfo;
            this.stockTable?.update(this.stock, this.quotes, true);
        };
        stream.onerror = ()=>{
            void check();
        };
        void check();
        this.heartbeat = window.setInterval(()=>{
            if (stream.readyState !== EventSource.OPEN) void check();
            if (this.lastTick && Date.now() - this.lastTick > 30000) {
                this.tickInfo = 'Quote delayed | ' + time(this.lastTick) + ' IST';
                $('sc-tick').textContent = this.tickInfo;
            }
            if (this.target && cutoff(Date.now()) !== this.target) this.hooks.sync();
        }, 3000);
    }
    async refresh(seq) {
        let wait = 9000;
        try {
            const { bars, now } = await api('candles?mode=live');
            if (seq !== this.seq) return;
            const last = bars.at(-1), t = cutoff(Date.now());
            if (!last || Math.abs(now - Date.now()) > 30000) throw Error('Check your system clock and data latency.');
            this.loadHistory();
            const fresh = validTarget(bars, t, now, true);
            this.candlesReady = fresh;
            const next = fresh ? t : 0;
            if (this.liveEnabled) {
                const start = Math.max(this.windowStart, this.lastCheck || 0);
                for (const bar of bars){
                    if (bar.t < start || bar.t >= t || slot(bar.t) === 0 || this.ledger.some((x)=>x.target === bar.t) || this.missed.includes(bar.t)) continue;
                    this.missed.unshift(bar.t);
                    this.hooks.log('No saved forecast for ' + hm(bar.t) + ' IST.');
                }
                this.missed.splice(500);
                this.lastCheck = Math.min(t, last.t + STEP);
            }
            settle(this.ledger, bars);
            this.save();
            const reset = this.target !== next || !this.view.length, changed = reset || this.view.at(-1)?.t !== last.t;
            this.target = next;
            const newStockCutoff = last.t + STEP;
            const stockReset = this.stockCutoff !== newStockCutoff;
            if (stockReset) {
                this.stockCutoff = newStockCutoff;
                this.stock = undefined;
                this.stockAt = undefined;
                clearTimeout(this.breadthTimer);
            }
            if (changed) {
                const first = !this.view.length;
                this.view = bars;
                this.lastClose = last.c;
                this.hooks.bars(bars, reset, first);
            }
            const open = regular(t);
            this.status = !this.liveEnabled ? 'Paused · enable Live updates to resume' : fresh ? 'Completed bars only · same-session targets' : open && slot(t) === 0 ? 'First target starts at 09:20 IST' : open ? 'Waiting for the last completed 5m bar' : 'Outside normal trading hours · use replay';
            if (this.liveEnabled) this.connect();
            this.render();
            if (stockReset) void this.breadth();
            if (next && this.liveEnabled && next !== this.lastAttempt && this.canRun) {
                this.lastAttempt = next;
                this.hooks.auto();
            }
            wait = fresh && this.feed?.state !== 'Market closed' ? Math.max(1500, t + STEP - Date.now() + 1100) : open ? 6000 : 45000;
        } catch (e) {
            if (seq !== this.seq) return;
            this.status = e.message;
            this.candlesReady = false;
            if (!this.current || cutoff(Date.now()) !== this.target) {
                this.target = 0;
                this.stock = undefined;
                if (this.view.length) this.hooks.bars(this.view, true, false);
            }
            this.render();
        }
        if (seq === this.seq && this.liveEnabled) this.timer = window.setTimeout(()=>void this.refresh(seq), wait);
    }
    accept(f) {
        const target = f.times[0], issued = Date.now();
        const s = summarize(f), mean = f.mean?.[0];
        const entry = {
            mode: this.mode,
            model: f.label,
            target,
            issued,
            prior: f.anchor.c,
            pred: s.endMedian,
            up: s.pUp,
            bound: s.pUpBound,
            lo: s.endLo,
            hi: s.endHi,
            open: mean?.o,
            high: mean?.h,
            low: mean?.l,
            close: mean?.c,
            latency: f.ms,
            seed: f.settings.semilla,
            context: Number(f.settings.contexto),
            paths: f.samples,
            late: this.live && issued - target > 60000,
            breadthAt: this.stock?.target === target ? this.stockAt : undefined,
            breadth: this.stock?.target === target ? this.compact() : undefined
        };
        const added = record(this.ledger, entry);
        if (added) {
            try {
                localStorage.setItem(this.key + '-chart', JSON.stringify({
                    issued,
                    f
                }, (_, v)=>v instanceof Float32Array || v instanceof Float64Array ? Array.from(v) : v));
            } catch  {
                this.saved = false;
            }
            settle(this.ledger, this.view);
            this.missed = this.missed.filter((t)=>t !== target);
            this.save();
        }
        this.render();
        return added && this.target === target && (!this.live || cutoff(issued) === target);
    }
    render() {
        if (!this.active) return;
        const row = this.current, target = this.target, latest = this.view.at(-1), done = row?.actual != null;
        $('sc-status').textContent = this.status;
        this.showConnection();
        $('sc-tick').textContent = this.tickInfo;
        $('sc-day').textContent = target ? dateIST(target) + ' · IST' : latest ? 'Last data ' + dateIST(latest.t) + ' · IST' : 'NSE · IST';
        const actions = $('sc-action');
        actions.replaceChildren();
        if (this.live) actions.append(btn('Retry', ()=>this.hooks.change(this.mode)));
        if (!this.live && row) {
            if (!done) actions.append(btn('Reveal actual', ()=>this.reveal(), 'primary'));
            else if (this.cursor < this.pool.length - 1) actions.append(btn('Next candle →', ()=>{
                this.cursor++;
                this.select();
            }, 'primary'));
            else actions.append(h('span', {}, 'Session complete'));
        }
        if (this.live && !this.target && this.liveEnabled && this.status.includes('Outside normal')) {
            actions.append(btn('Replay last session', ()=>this.hooks.change('replay'), 'primary'));
        }
        if (!this.live && this.ledger.length) {
            actions.append(btn('Restart', ()=>{
                if (!confirm('Clear this replay’s saved forecasts and restart?')) return;
                this.ledger = [];
                try {
                    localStorage.removeItem(this.key + '-chart');
                } catch  {
                    this.saved = false;
                }
                this.save();
                this.hooks.change(this.mode);
            }));
        }
        if (!this.view.length) {
            $('sc-grid').replaceChildren();
            this.showBreadth();
            $('sc-outcome').replaceChildren();
            this.history();
            this.hooks.sync();
            return;
        }
        const diff = row ? row.pred - row.prior : undefined;
        const label = row ? sign(diff) : 'Ready';
        const close = target ? hm(target - STEP) + '–' + hm(target) : latest ? hm(latest.t) + '–' + hm(latest.t + STEP) : '—';
        const settled = row?.prior ?? latest?.c;
        $('sc-grid').replaceChildren(tag('Last input · IST', close, 'Close ' + price(settled)), tag('Target · IST', target ? hm(target) + '–' + hm(target + STEP) : 'Waiting', row ? done ? 'Settled' : row.late ? 'Late · unscored' : this.live ? 'Tracking close' : 'Forecast locked' : target ? 'Next 5 minutes' : 'No active target', 'sc-blue'), tag('Median close', row ? price(row.pred) : '—', row ? label + ' · ' + row.model : target ? 'Select Forecast' : 'Waiting for data', diff ? diff > 0 ? 'sc-green' : 'sc-red' : ''), tag(row?.paths === 0 ? 'Estimated up' : 'Upward paths', row ? (row.bound || '') + Math.round(row.up * 100) + '%' : '—', row?.paths ? Math.round(row.up * row.paths) + ' of ' + row.paths + ' paths' : row ? 'From quantiles' : 'Scenario share'));
        $('sc-outcome').replaceChildren();
        if (row) {
            const line = row.open === undefined ? 'Close only' : 'Mean candle  O ' + price(row.open) + '   H ' + price(row.high) + '   L ' + price(row.low) + '   C ' + price(row.close);
            const outcome = done ? 'Actual ' + price(row.actual) + ' · Error ' + price(Math.abs(row.actual - row.pred)) + ' pts · ' + (diff * (row.actual - row.prior) > 0 ? 'Direction correct' : diff * (row.actual - row.prior) < 0 ? 'Direction missed' : 'Flat · excluded') : this.live ? 'Issued ' + time(row.issued) + ' IST' + (row.late ? ' · Late, excluded' : '') : 'Reveal to compare';
            $('sc-outcome').append(h('span', {}, line), h('b', {}, outcome));
        }
        this.showBreadth(diff);
        this.history();
        this.hooks.sync();
    }
    showBreadth(diff) {
        const el = $('sc-breadth');
        const b = this.stock ?? measure(this.target, [], 'Waiting for matching completed stock candles.');
        const direction = agreement(b, diff);
        if (!this.stockTable) {
            this.stockTable = new StockTable();
            el.replaceChildren(h('div', {
                class: 'sc-breadth-summary'
            }), this.stockTable.element);
        }
        const summary = el.querySelector('.sc-breadth-summary');
        const details = this.stockTable;
        details.update(this.stock, this.quotes, this.live);
        const bar = h('div', {
            class: 'sc-track'
        });
        for (const [value, color] of [
            [
                b.up,
                'up'
            ],
            [
                b.down,
                'down'
            ],
            [
                b.flat,
                'muted'
            ]
        ]){
            const part = h('i');
            part.style.width = value * 2 + '%';
            part.style.background = 'var(--' + color + ')';
            bar.append(part);
        }
        summary.replaceChildren(h('div', {
            class: 'sc-b-head'
        }, h('b', {}, 'Confirmed 5m breadth (equal-weight)'), h('span', {
            class: 'sc-green'
        }, b.up + ' up'), h('span', {
            class: 'sc-red'
        }, b.down + ' down'), h('span', {}, b.flat + ' flat'), h('span', {}, 50 - b.missing + '/50'), h('strong', {
            class: 'sc-signal'
        }, direction)), bar);
        summary.append(h('div', {
            class: 'sc-caption'
        }, b.reason || 'Advancing share ' + (b.missing ? 'unavailable' : b.up * 2 + '%') + ' · Higher 5m volume ' + (b.volumeCount ? b.active + '/' + b.volumeCount : 'unavailable') + ' · Separate from model output'));
    }
    history() {
        const el = $('tab-history'), a = stats(this.ledger);
        const save = btn('Save JSON', ()=>download('sirius-' + this.mode + '.json', JSON.stringify({
                mode: this.mode,
                entries: this.ledger,
                missed: this.missed
            }, null, 2), 'application/json'));
        const head = h('div', {
            class: 'sc-history-head'
        }, h('b', {}, names[this.mode] + ' · ' + a.count + ' scored'), h('span', {}, this.saved ? 'Saved in this browser' : 'Browser storage unavailable'), save);
        const metrics = h('div', {
            class: 'sc-grid'
        }, tag('Direction', a.n ? a.hits + ' / ' + a.n : '—', 'Flat moves excluded'), tag('Mean absolute error', price(a.mae ?? undefined), 'Index points'), tag('Skill vs last close', a.skill != null ? a.skill.toFixed(1) + '%' : '—', 'Positive is better'), tag('Inside p10–p90', a.count ? Math.round(100 * a.inside / a.count) + '%' : '—', 'Target coverage 80%'));
        const groups = byBreadth(this.ledger);
        const correct = (g)=>g.n ? g.hits + ' of ' + g.n + ' correct (' + Math.round(100 * g.hits / g.n) + '%)' : 'No scored directions';
        const comparison = h('div', {
            class: 'sc-groups'
        }, ...[
            [
                'Breadth agreed',
                groups.agree
            ],
            [
                'Breadth disagreed',
                groups.conflict
            ]
        ].map(([title, group])=>h('div', {}, h('small', {}, title), h('strong', {}, correct(group)))));
        const table = h('table', {}, h('thead', {}, h('tr', {}, ...[
            'Target IST',
            'Model',
            'Issued IST',
            'Median',
            'Actual',
            'Direction',
            'Breadth at cutoff',
            'Status'
        ].map((s)=>h('th', {}, s)))));
        const body = h('tbody');
        for (const r of this.ledger){
            const b = r.breadth;
            body.append(h('tr', {}, ...[
                dateIST(r.target) + ' ' + hm(r.target),
                r.model,
                time(r.issued),
                price(r.pred),
                price(r.actual),
                sign(r.pred - r.prior),
                b && !b.missing ? b.up + ' ↑ / ' + b.down + ' ↓' : '—',
                r.late ? 'Late · excluded' : r.actual == null ? 'Pending' : (r.pred - r.prior) * (r.actual - r.prior) > 0 ? 'Hit' : (r.pred - r.prior) * (r.actual - r.prior) < 0 ? 'Miss' : 'Flat'
            ].map((x)=>h('td', {}, x))));
        }
        table.append(body);
        el.replaceChildren(head, metrics, comparison, h('div', {
            class: 'scroll-card card'
        }, h('div', {
            class: 'table-wrap'
        }, table)), h('p', {
            class: 'hint'
        }, 'First forecast per target · last 500 per mode · pooled across model choices. Live forecasts issued after 60 seconds are excluded. The breadth comparison requires a non-tied count with all 50 stocks and, in live mode, arrival within 60 seconds.'), h('p', {
            class: 'hint'
        }, this.missed.length ? 'Missing forecasts · ' + this.missed.map((t)=>dateIST(t) + ' ' + hm(t)).join(', ') : ''));
    }
}
