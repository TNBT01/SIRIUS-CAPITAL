import { normalizeEntry } from './metrics.js';
import { brand } from '../brand.js';
import { StockTable } from './stocks.js';
import { summarize } from '../forecast.js';
import { $, fmtPrice, h } from '../ui/dom.js';
import { STEP, IST, agreement, attachBreadth, cutoff, dateIST, hm, measure, practice, record, setSession, regular, settle, slot, validTarget } from './core.js';
import { timing, clock, ExchangeClock, Forming, decodeForecast, encodeForecast, archive, archived, mergeArchive } from './live.js';
import { historyView, thresholds } from './history.js';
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
    clock = new ExchangeClock();
    forming = new Forming();
    arrival = 0;
    publishedPrice;
    lastPacket = 0;
    historyUI;
    checking = false;
    boundary = 0;
    engine = 'MODEL LOADING';
    socketLost = false;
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
    tickInfo = '';
    windowStart = 0;
    lastCheck = 0;
    constructor(hooks){
        this.hooks = hooks;
        $('sc-panel').prepend(h('div', {
            id: 'sc-clock'
        }), h('div', {
            id: 'sc-engine'
        }));
        window.addEventListener('storage', (e)=>{
            if (!this.active || !this.live || e.key !== this.key) return;
            const old = this.current;
            this.mergeSaved();
            if (!old && this.current) this.hooks.bars(this.view, true, false);
            this.render();
        });
    }
    get confirmedAt() {
        return this.arrival;
    }
    get key() {
        return 'sirius-base-1-' + this.mode;
    }
    get live() {
        return this.mode === 'live';
    }
    get records() {
        return this.ledger;
    }
    get current() {
        return this.ledger.find((e)=>e.target === this.target);
    }
    get canRun() {
        return this.active && (!this.live || this.liveEnabled && this.candlesReady && this.openMarket && this.feed?.auth !== 'Auth failed' && this.feed?.auth !== 'Missing token') && !!this.target && !this.current && validTarget(this.view, this.target, this.clock.now(), this.live);
    }
    get openMarket() {
        return regular(cutoff(this.clock.now())) && this.feed?.state !== 'Market closed' && (this.feed?.exchange == null || this.feed.exchange === 2);
    }
    engineState(label) {
        this.engine = label;
        if (this.active) this.pulse();
    }
    resume() {
        if (!this.active || !this.live || !this.liveEnabled) return;
        this.pulse();
        if (!this.checking && (!this.candlesReady || this.socketLost)) {
            clearTimeout(this.timer);
            void this.refresh(this.seq);
        }
    }
    pulse() {
        const now = this.clock.now();
        const { start, end, text, tone } = clock(now);
        const active = this.live && this.liveEnabled;
        const open = active && this.openMarket;
        const fresh = open && !this.socketLost && this.feed?.index === 'Live' && this.feed.auth !== 'Auth failed' && now - this.lastTick <= 30000 && cutoff(this.lastTick) === start;
        const disconnected = this.feed?.auth === 'Auth failed' || this.feed?.auth === 'Missing token';
        const label = !active ? '' : !open ? 'MARKET CLOSED' : disconnected ? 'AUTH ERROR' : text;
        const bar = open && this.forming.bar?.t === start ? this.forming.bar : undefined;
        if (active && this.boundary !== start) {
            this.target = 0;
            this.boundary = start;
            if (this.view.length) this.hooks.bars(this.view, true, false);
            this.candlesReady = false;
            this.hooks.sync();
            if (!this.checking) {
                clearTimeout(this.timer);
                void this.refresh(this.seq);
            }
        }
        this.hooks.display(bar, label, open ? tone : '', fresh, this.ledger);
        const summary = $('sc-clock');
        summary.dataset.tone = open ? tone : '';
        summary.textContent = active ? 'NIFTY 50 | 5m IST | ' + (open ? hm(start) + ' - ' + hm(end) + ' | ' + text + ' remaining | Next close ' + time(end) : label) + ' | ' + (fresh && bar ? fmtPrice(bar.c) + (this.forming.partial ? ' (partial OHLC)' : '') : 'No fresh quote') + (this.stockCutoff ? ' | Confirmed through ' + hm(this.stockCutoff) : '') : names[this.mode] + ' | 5m IST';
        const current = this.current;
        const engine = $('sc-engine');
        engine.title = current ? 'Target ' + time(current.target) + ' IST | Issued ' + time(current.issued) + ' IST | ' + current.source : this.status;
        engine.textContent = this.engine + ' | ' + (current && current.target === start && open ? 'FORECAST READY' : open && !this.candlesReady ? 'WAITING FOR CONFIRMED CANDLE' : this.status);
        if (active) this.hooks.quote(fresh && bar ? bar.c : 0, fresh ? this.lastTick : 0);
        if (active && !fresh && this.lastTick && now - this.lastTick > 30000) $('sc-tick').textContent = 'STALE DATA | ' + time(this.lastTick) + ' IST';
    }
    close() {
        this.forming = new Forming();
        this.historyUI = undefined;
        this.boundary = this.lastPacket = this.arrival = this.lastTick = 0;
        this.socketLost = this.checking = false;
        this.publishedPrice = undefined;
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
        this.publishedPrice = undefined;
        this.lastCheck = 0;
        $('sc-panel').hidden = true;
        $('sc-history-tab').hidden = true;
    }
    restore() {
        const entry = this.current;
        if (!entry || entry.expired) return null;
        try {
            return decodeForecast(localStorage.getItem(this.key + '-chart') ?? 'null', entry);
        } catch  {
            return null;
        }
    }
    save() {
        try {
            this.mergeSaved();
            localStorage.setItem(this.key, JSON.stringify(this.ledger, (key, value)=>key === 'snapshot' || key === 'contextBars' ? undefined : value));
            localStorage.setItem(this.key + '-missed', JSON.stringify(this.missed));
        } catch  {
            this.saved = false;
        }
    }
    loadHistory() {
        if (this.haveHistory) return;
        this.ledger = read(this.key, []).map(normalizeEntry);
        this.missed = read(this.key + '-missed', []);
        this.haveHistory = true;
    }
    async open(mode, liveEnabled) {
        this.close();
        this.active = true;
        this.clock.offset = 0;
        this.mode = mode;
        this.liveEnabled = liveEnabled;
        this.ledger = [];
        this.missed = [];
        this.haveHistory = false;
        this.loadHistory();
        if (this.live) {
            const version = this.seq;
            try {
                const restored = await mergeArchive(this.key, this.ledger, true);
                if (version !== this.seq) return;
                this.ledger = restored.map(normalizeEntry);
                const targets = new Set(this.ledger.map((r)=>r.target));
                this.missed = this.missed.filter((t)=>!targets.has(t));
                this.save();
                const last = this.ledger.find((r)=>!r.expired && r.snapshot);
                if (last) localStorage.setItem(this.key + '-chart', last.snapshot);
            } catch  {
                this.saved = false;
            }
            if (version !== this.seq) return;
        }
        this.status = 'Loading completed candles…';
        this.windowStart = this.boundary = cutoff(this.clock.now());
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
        if (attachBreadth(row, value, this.stockAt)) {
            this.save();
            if (row && this.live) void archive(this.key, row).catch(()=>{
                this.saved = false;
            });
        }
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
        el.textContent = f ? f.state + ' | Broker: ' + f.auth + ' | Stream: ' + (f.socket ?? f.state) + ' | Index: ' + (this.socketLost ? 'STALE DATA' : f.index) + (f.indexTime ? ' ' + time(f.indexTime) + ' IST (' + Math.max(0, Math.floor((this.clock.now() - f.indexTime) / 1000)) + 's old)' : '') + (f.feedTime ? ' | Feed ' + time(f.feedTime) + ' IST' : '') + ' | Stocks: ' + f.fresh + '/50 fresh, ' + f.stale + ' stale, ' + f.missing + ' missing' + ' | Confirmed candles: ' + f.candles + (f.confirmed ? ' ' + time(f.confirmed) + ' IST' : '') + ' | Freshness limit 30s' + (f.error ? ' | ' + f.error : '') + (this.candlesReady && f.index !== 'Live' ? ' | Forecast uses confirmed REST candles' : '') : 'Connecting | Awaiting broker status';
    }
    connect() {
        if (this.stream || !this.liveEnabled) return;
        const stream = this.stream = new EventSource('/api/ticks');
        const seq = this.seq;
        const apply = (f)=>{
            if (seq !== this.seq || stream !== this.stream) return;
            const wasClosed = !this.openMarket;
            const restored = this.feed?.auth === 'Auth failed' && f.auth === 'Authenticated';
            this.feed = f;
            if (f.auth === 'Auth failed' || f.auth === 'Missing token') {
                stream.close();
                clearTimeout(this.timer);
                window.dispatchEvent(new Event('broker-expired'));
            }
            if (restored && this.canRun) this.hooks.auto();
            if (wasClosed && this.openMarket && !this.checking) {
                clearTimeout(this.timer);
                void this.refresh(seq);
            }
            this.showConnection();
            this.hooks.sync();
        };
        let polling = false;
        const check = async ()=>{
            if (polling) return;
            polling = true;
            try {
                const sent = Date.now();
                const status = await api('status');
                if (seq !== this.seq) return;
                if (status.serverNow) this.clock.sync(status.serverNow, sent, Date.now());
                if (!this.lastPacket || this.socketLost || status.auth === 'Missing token' || status.auth === 'Auth failed') apply(status);
            } catch  {
                if (seq === this.seq && stream === this.stream) $('sc-connection').textContent = 'Connection unavailable. Retry locally.';
            } finally{
                polling = false;
            }
        };
        stream.onmessage = (ev)=>{
            if (stream !== this.stream) return;
            const data = JSON.parse(ev.data);
            const recovering = this.socketLost;
            this.socketLost = false;
            this.lastPacket = Date.now();
            if (data.status.serverNow) this.clock.sync(data.status.serverNow, this.lastPacket, this.lastPacket);
            if (recovering && !this.checking) {
                clearTimeout(this.timer);
                void this.refresh(seq);
            }
            apply(data.status);
            this.quotes = data.stocks;
            const q = data.index;
            if (q?.time && data.status.index === 'Live' && this.openMarket && this.forming.tick(q.price, q.time, this.clock.now())) {
                if (data.candle) this.forming.envelope(data.candle);
                this.lastTick = q.time;
                this.publishedPrice = q.price;
                this.tickInfo = 'Live quote | ' + time(q.time) + ' IST' + (q.cp ? ' | Day ' + price(q.price - q.cp) + ' (' + ((q.price / q.cp - 1) * 100).toFixed(2) + '%)' : '');
            } else if (data.candle && data.status.index === 'Live' && this.openMarket) {
                this.forming.envelope(data.candle);
            } else if (data.status.index !== 'Live' || !q?.time) {
                this.tickInfo = q?.time ? data.status.index + ' | ' + time(q.time) + ' IST' : 'Waiting for index quote';
            }
            $('sc-tick').textContent = this.tickInfo;
            this.pulse();
            this.stockTable?.update(this.stock, this.quotes, true);
        };
        stream.onerror = ()=>{
            if (seq !== this.seq) return;
            this.socketLost = true;
            if (stream.readyState === EventSource.CLOSED) window.dispatchEvent(new Event('broker-expired'));
            this.pulse();
            void check();
        };
        void check();
        let checked = Date.now();
        this.heartbeat = window.setInterval(()=>{
            if (Date.now() - checked > 30000) {
                checked = Date.now();
                void check();
            }
            if (Date.now() - this.lastPacket > 5000) this.socketLost = true;
            if (this.socketLost) $('sc-connection').textContent = 'Reconnecting | STALE DATA | ' + (this.feed?.auth ?? 'Checking broker');
            this.pulse();
        }, 1000);
    }
    async refresh(seq) {
        if (seq !== this.seq || this.checking) return;
        this.checking = true;
        let wait = 9000;
        try {
            const sent = Date.now();
            const { bars, now, forming, schedule } = await api('candles?mode=live');
            if (seq !== this.seq) return;
            this.clock.sync(now, sent, Date.now());
            const received = this.clock.now();
            if (schedule) setSession(dateIST(now), schedule);
            if (forming) this.forming.recover(forming, received);
            const last = bars.at(-1), t = cutoff(received);
            if (!last || Math.abs(now - received) > 30000 || last.t + STEP > now) throw Error('Check your system clock and data latency.');
            this.loadHistory();
            const fresh = validTarget(bars, t, now, true);
            if (fresh && this.target === t && this.current && !this.current.expired && !this.candlesReady) this.hooks.bars(this.view, true, false);
            if (fresh && this.target !== t) this.arrival = received;
            this.candlesReady = fresh;
            const next = fresh ? t : 0;
            if (this.liveEnabled) {
                const start = Math.max(this.windowStart, this.lastCheck || 0);
                for (const bar of bars){
                    if (bar.t < start || bar.t >= t || slot(bar.t) === 0 || this.ledger.some((x)=>x.target === bar.t) || this.missed.includes(bar.t)) continue;
                    this.missed.unshift(bar.t);
                    this.hooks.log('No saved forecast for ' + hm(bar.t) + ' IST.');
                }
                this.lastCheck = Math.min(t, last.t + STEP);
            }
            this.mergeSaved();
            if (settle(this.ledger, bars, true)) {
                const settled = this.ledger.filter((row)=>row.actual != null && row.target >= bars[0].t);
                void mergeArchive(this.key, settled).catch(()=>{
                    this.saved = false;
                    this.history();
                });
            }
            this.save();
            const reset = this.target !== next || !this.view.length, changed = reset || this.view.length !== bars.length || this.view.some((before, i)=>{
                const next = bars[i];
                return before.t !== next.t || before.o !== next.o || before.c !== next.c || before.h !== next.h || before.l !== next.l;
            });
            this.boundary = t;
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
            const sessionLabel = schedule?.length === 0 ? 'Exchange holiday' : schedule?.some((x)=>x.start > received) ? 'Pre-market' : schedule ? 'Market closed' : 'Outside regular hours';
            this.status = !this.liveEnabled ? 'Paused · enable Live updates to resume' : fresh ? 'Completed bars only · same-session targets' : open && slot(t) === 0 ? 'First target starts at ' + hm(t + STEP) + ' IST' : open ? 'WAITING FOR CONFIRMED CANDLE' : sessionLabel + ' | Use replay';
            if (this.liveEnabled) this.connect();
            this.render();
            if (stockReset) void this.breadth();
            if (next && this.liveEnabled && this.canRun) {
                this.hooks.auto();
            }
            wait = fresh && this.feed?.state !== 'Market closed' ? Math.max(1500, t + STEP - this.clock.now() + 200) : open ? 6000 : 45000;
        } catch (e) {
            if (seq !== this.seq) return;
            this.status = e.message;
            this.candlesReady = false;
            if (!this.current || cutoff(this.clock.now()) !== this.target) {
                this.target = 0;
                this.stock = undefined;
                if (this.view.length) this.hooks.bars(this.view, true, false);
            }
            this.render();
        }
        if (seq !== this.seq) return;
        if (this.boundary !== cutoff(this.clock.now())) wait = 250;
        this.pulse();
        this.checking = false;
        if (this.feed?.auth === 'Auth failed' || this.feed?.state === 'Market closed' || /429/.test(this.status)) wait = Math.max(wait, 30000);
        if (this.liveEnabled && this.feed?.auth !== 'Auth failed') this.timer = window.setTimeout(()=>void this.refresh(seq), wait);
    }
    mergeSaved() {
        if (!this.live) return;
        const known = new Map(this.ledger.map((e)=>[
                e.target,
                e
            ]));
        for (const saved of read(this.key, [])){
            const local = known.get(saved.target);
            if (!local || saved.actual !== undefined && (saved.revisions?.length ?? 0) > (local.revisions?.length ?? -1) || !local.breadth && saved.breadth) known.set(saved.target, normalizeEntry(saved));
        }
        this.ledger = [
            ...known.values()
        ].sort((a, b)=>b.target - a.target);
    }
    async issue(job) {
        if (!this.live) return job();
        const seq = this.seq, target = this.target;
        const run = async ()=>{
            if (seq !== this.seq || target !== this.target) return;
            this.mergeSaved();
            if (!this.current) {
                const original = await archived(this.key, target).catch(()=>{
                    this.saved = false;
                    return undefined;
                });
                if (seq !== this.seq || target !== this.target) return;
                if (original) {
                    this.ledger.unshift(normalizeEntry(original));
                    this.save();
                    if (original.snapshot) try {
                        localStorage.setItem(this.key + '-chart', original.snapshot);
                    } catch  {
                        this.saved = false;
                    }
                }
            }
            if (this.current) {
                this.hooks.bars(this.view, true, false);
                this.render();
            } else if (this.canRun) await job();
        };
        if (navigator.locks) await navigator.locks.request(this.key + '-issue', run);
        else await run();
    }
    async accept(f, started, finished, automatic) {
        const target = f.times[0], issued = this.clock.now();
        if (f.times.length !== 1 || f.anchor.t + STEP !== target || this.ledger.some((e)=>e.target === target)) return false;
        const expired = this.live && timing(target, issued, thresholds) === 'Expired';
        if (this.live && !expired && (!this.canRun || target !== this.target || issued < target || f.anchor.c !== this.view.at(-1)?.c)) return false;
        const s = summarize(f), mean = f.mean?.[0];
        const entry = {
            mode: this.mode,
            id: 'nifty50:5m:' + this.mode + ':' + target,
            model: brand.model,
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
            started,
            finished,
            expired,
            confirmedAt: this.live ? Number(f.settings.confirmedAt) || this.arrival : undefined,
            settings: f.settings,
            backend: String(f.settings.backend),
            source: automatic ? 'automatic' : 'manual',
            publicationPrice: this.live && this.feed?.index === 'Live' && !this.socketLost && cutoff(this.lastTick) === target && issued - this.lastTick <= 30000 ? this.publishedPrice : undefined,
            down: f.paths?.filter((p)=>p[3] < f.anchor.c).length / f.samples,
            targetEnd: target + STEP,
            direction: sign(s.endMedian - f.anchor.c),
            movePct: (s.endMedian / f.anchor.c - 1) * 100,
            q: f.q.map((level)=>level[0]),
            flat: f.paths ? f.paths.filter((p)=>p[3] === f.anchor.c).length / f.samples : undefined,
            contextBars: this.view.filter((c)=>c.t < target).slice(-32),
            snapshot: encodeForecast({
                issued,
                f
            }),
            seed: f.settings.semilla,
            context: Number(f.settings.contexto),
            paths: f.samples,
            late: this.live && timing(target, issued, thresholds) === 'Late',
            breadthAt: this.stock?.target === target ? this.stockAt : undefined,
            breadth: this.stock?.target === target ? this.compact() : undefined
        };
        const seq = this.seq;
        if (this.live) {
            try {
                const stored = await archive(this.key, entry);
                if (seq !== this.seq) return false;
                if (stored.issued !== issued || stored.snapshot !== entry.snapshot) {
                    this.mergeSaved();
                    if (!this.current) this.ledger.unshift(normalizeEntry(stored));
                    this.render();
                    return false;
                }
            } catch  {
                this.saved = false;
                if (!navigator.locks || seq !== this.seq) return false;
            }
        }
        const added = record(this.ledger, entry);
        if (added) {
            if (!this.live) void archive(this.key, entry).catch(()=>{
                this.saved = false;
            });
            if (!expired) try {
                localStorage.setItem(this.key + '-chart', entry.snapshot);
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
        if (this.live && !this.target && this.liveEnabled && /Market closed|Pre-market|holiday|Outside regular/.test(this.status)) {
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
        $('sc-grid').replaceChildren(tag('Last input · IST', close, 'Close ' + price(settled)), tag('Target · IST', target ? hm(target) + '–' + hm(target + STEP) : 'Waiting', row ? done ? 'Settled' : row.expired ? 'Late · unscored' : this.live ? 'Tracking close' : 'Forecast locked' : target ? 'Next 5 minutes' : 'No active target', 'sc-blue'), tag('Median close', row ? price(row.pred) : '—', row ? label + ' · ' + brand.model : target ? 'Select Forecast' : 'Waiting for data', diff ? diff > 0 ? 'sc-green' : 'sc-red' : ''), tag(row?.paths === 0 ? 'Estimated up' : 'Upward paths', row ? (row.bound || '') + Math.round(row.up * 100) + '%' : '—', row?.paths ? Math.round(row.up * row.paths) + ' of ' + row.paths + ' paths' : row ? 'From quantiles' : 'Scenario share'));
        $('sc-outcome').replaceChildren();
        if (row) {
            const line = row.open === undefined ? 'Close only' : 'Mean candle  O ' + price(row.open) + '   H ' + price(row.high) + '   L ' + price(row.low) + '   C ' + price(row.close);
            const outcome = done ? 'Actual ' + price(row.actual) + ' · Error ' + price(Math.abs(row.actual - row.pred)) + ' pts · ' + (diff * (row.actual - row.prior) > 0 ? 'Direction correct' : diff * (row.actual - row.prior) < 0 ? 'Direction missed' : 'Flat · excluded') : this.live ? 'Issued ' + time(row.issued) + ' IST' + (row.expired ? ' · Expired, excluded' : '') : 'Reveal to compare';
            $('sc-outcome').append(h('span', {}, line + (done ? ' | Actual O/H/L/C ' + [
                row.actualOpen,
                row.actualHigh,
                row.actualLow,
                row.actual
            ].map((v)=>price(v)).join(' / ') : '')), h('b', {}, outcome));
        }
        if (row) {
            const delay = (stamp, base = row.target)=>stamp == null ? '-' : ((stamp - base) / 1000).toFixed(2) + 's';
            const move = row.pred - row.prior;
            $('sc-outcome').append(h('span', {}, brand.model + ' | Reference ' + price(row.prior) + ' | Median move ' + price(move) + ' (' + (100 * move / row.prior).toFixed(3) + '%) | p10-p90 ' + price(row.lo) + ' - ' + price(row.hi) + ' | Width ' + price(row.hi - row.lo)), h('span', {}, 'Path shares | Up ' + (row.up * 100).toFixed(1) + '% | Down ' + (row.down == null ? '-' : (row.down * 100).toFixed(1) + '%') + ' | Flat ' + (row.down == null ? '-' : (Math.max(0, 1 - row.down - row.up) * 100).toFixed(1) + '%') + ' | ' + row.paths + ' paths'), h('span', {}, (row.backend ?? '') + ' | Inference ' + (row.latency / 1000).toFixed(2) + 's' + (this.live ? ' | Data ' + delay(row.confirmedAt) + ' | Total ' + delay(row.issued) + ' | ' + timing(row.target, row.issued, thresholds) : '')), h('span', {}, 'Published ' + time(row.issued) + ' IST | ' + (row.source ?? this.mode) + ' | Spot ' + price(row.publicationPrice) + ' | Seed ' + (row.seed ?? '-') + ' | Context ' + row.context));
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
        this.pulse();
        this.historyUI ??= historyView($('tab-history'), this.mode, async (entry)=>{
            const seq = this.seq;
            const saved = entry.snapshot ? entry : await archived(this.key, entry.target).catch(()=>undefined);
            if (seq !== this.seq) return;
            if (!saved?.snapshot) return this.hooks.log('No original chart was saved for this legacy entry.');
            const f = decodeForecast(saved.snapshot, entry);
            if (!f) return this.hooks.log('Saved chart validation failed.');
            const bars = saved.contextBars?.slice() ?? [
                f.anchor
            ];
            if (entry.actual != null) bars.push({
                t: entry.target,
                o: entry.actualOpen ?? entry.actual,
                h: entry.actualHigh ?? Math.max(entry.actualOpen ?? entry.actual, entry.actual),
                l: entry.actualLow ?? Math.min(entry.actualOpen ?? entry.actual, entry.actual),
                c: entry.actual,
                v: entry.actualVolume ?? 0,
                a: 0
            });
            this.hooks.review(bars, f);
        });
        this.historyUI(this.ledger, this.saved, this.missed);
    }
}
