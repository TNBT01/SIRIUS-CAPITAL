import { IST } from './core.js';
import { h, fmtPrice } from '../ui/dom.js';
export function percent(latest, prior) {
    return latest != null && prior != null && Number.isFinite(latest) && Number.isFinite(prior) && prior > 0 && latest >= 0 ? 100 * (latest / prior - 1) : null;
}
const pct = (x)=>x == null ? 'Unavailable' : (x > 0 ? '\u2191 +' : x < 0 ? '\u2193 -' : '') + Math.abs(x).toFixed(2) + '%';
const tone = (x)=>x == null || !x ? '' : x > 0 ? 'sc-green' : 'sc-red';
const number = (x)=>x == null ? 'Unavailable' : fmtPrice(x);
const labels = [
    [
        'company',
        'Company'
    ],
    [
        'symbol',
        'Symbol'
    ],
    [
        'price',
        'LTP'
    ],
    [
        'day',
        'Day %'
    ],
    [
        'change',
        'Last closed 5m %'
    ],
    [
        'volume',
        '5m volume'
    ],
    [
        'volumeChange',
        '5m volume change %'
    ],
    [
        'time',
        'Last update IST'
    ],
    [
        'freshness',
        'Freshness'
    ]
];
export class StockTable {
    element = h('details', {}, h('summary', {}, 'View stocks'));
    body = h('tbody');
    caption = h('p', {
        class: 'sc-caption'
    });
    leaders = h('p', {
        class: 'sc-caption'
    });
    search = h('input', {
        type: 'search',
        placeholder: 'Search name or symbol',
        'aria-label': 'Search stocks'
    });
    scroll = h('div', {
        class: 'sc-stock-table'
    });
    rows = [];
    sort = 'change';
    ascending = false;
    headers = new Map();
    constructor(){
        const headings = labels.map(([key, label])=>{
            const th = h('th', {}, h('button', {
                type: 'button',
                onclick: ()=>{
                    this.ascending = this.sort === key ? !this.ascending : typeof this.rows[0]?.[key] === 'string';
                    this.sort = key;
                    this.render();
                }
            }, label));
            this.headers.set(key, th);
            return th;
        });
        this.search.addEventListener('input', ()=>this.render());
        this.scroll.append(h('table', {}, h('thead', {}, h('tr', {}, ...headings)), this.body));
        this.element.append(this.caption, this.leaders, this.search, this.scroll);
    }
    update(breadth, quotes, live) {
        const pairs = new Map((breadth?.list ?? []).map((x)=>[
                x.symbol || x.name,
                x
            ]));
        const roster = new Map(quotes.map((q)=>[
                q.symbol,
                q
            ]));
        const symbols = new Set([
            ...pairs.keys(),
            ...roster.keys()
        ]);
        this.rows = [
            ...symbols
        ].map((symbol)=>{
            const b = pairs.get(symbol), q = roster.get(symbol);
            return {
                symbol,
                company: q?.company || b?.company || b?.name || symbol,
                price: live ? q?.price ?? null : b?.price ?? null,
                day: q ? percent(q.price, q.cp) : b?.day ?? null,
                change: b?.change ?? null,
                volume: b?.volume ?? null,
                volumeChange: b?.volumeChange ?? null,
                time: live ? q?.time ?? q?.feedTime ?? null : b?.time ?? null,
                feedOnly: live && !q?.time && !!q?.feedTime,
                freshness: live ? q?.fresh ? 'Fresh' : q?.source === 'snapshot' ? 'Snapshot' : q?.price != null ? 'Stale' : 'Missing' : 'Historical',
                fresh: !!q?.fresh
            };
        });
        const fresh = this.rows.filter((r)=>r.fresh && r.day != null);
        const up = fresh.filter((r)=>r.day > 0).length, down = fresh.filter((r)=>r.day < 0).length;
        this.caption.textContent = live ? 'Live day counts (equal-weight): ' + up + ' advances, ' + down + ' declines, ' + (fresh.length - up - down) + ' flat, ' + (50 - fresh.length) + ' unavailable' : 'Completed historical pairs at the selected cutoff';
        const metric = live ? 'day' : 'change';
        const sorted = this.rows.filter((r)=>r[metric] != null && (!live || r.fresh)).sort((a, b)=>b[metric] - a[metric]);
        const leader = (r)=>r ? r.symbol + ' ' + pct(r[metric]) : 'Unavailable';
        this.leaders.textContent = (live ? 'Day %' : 'Last closed 5m %') + ' | Top gainer: ' + leader(sorted.find((r)=>r[metric] > 0)) + ' | Top loser: ' + leader(sorted.slice().reverse().find((r)=>r[metric] < 0));
        this.render();
    }
    render() {
        const search = this.search.value.trim().toLowerCase();
        const rows = this.rows.filter((r)=>(r.company + ' ' + r.symbol).toLowerCase().includes(search));
        const key = this.sort;
        rows.sort((a, b)=>{
            const x = a[key], y = b[key];
            if (x == null) return y == null ? 0 : 1;
            if (y == null) return -1;
            const n = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
            return this.ascending ? n : -n;
        });
        for (const [k, th] of this.headers)th.setAttribute('aria-sort', k === key ? this.ascending ? 'ascending' : 'descending' : 'none');
        const scroll = this.scroll.scrollTop, left = this.scroll.scrollLeft;
        this.body.replaceChildren(...rows.map((r)=>h('tr', {}, h('td', {}, r.company), h('td', {}, r.symbol), h('td', {}, number(r.price)), h('td', {
                class: tone(r.day)
            }, pct(r.day)), h('td', {
                class: tone(r.change)
            }, pct(r.change)), h('td', {}, r.volume == null ? 'Unavailable' : r.volume.toLocaleString('en-IN')), h('td', {
                class: tone(r.volumeChange)
            }, pct(r.volumeChange)), h('td', {}, r.time ? new Date(r.time + IST).toISOString().slice(11, 19) + (r.feedOnly ? ' (feed)' : '') : 'Unavailable'), h('td', {}, r.freshness))));
        this.scroll.scrollTop = scroll;
        this.scroll.scrollLeft = left;
    }
}
