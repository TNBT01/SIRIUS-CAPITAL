import { brand } from '../brand.js';
import { t } from '../i18n.js';

import { ForecastChart } from '../chart.js';
import { fromKronos, summarize } from '../forecast.js';
import { fmtPct, fmtPrice } from '../ui/dom.js';
import { hydrateIcons, icon } from '../ui/icons.js';
import { backtestFigure, pathsFigure, tokensFigure, workFigure } from './figures.js';
const KEY = 'sirius-base-settings-1';
window.siriusReady = true;
function readTheme() {
    try {
        return JSON.parse(localStorage.getItem(KEY) ?? '{}').theme ?? 'auto';
    } catch  {
        return 'auto';
    }
}
function isDark(theme) {
    return theme === 'dark' || theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches;
}
const css = (name)=>getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const colors = ()=>({
        surface: css('--bg'),
        text: css('--text'),
        grid: css('--grid'),
        border: css('--border'),
        up: css('--up'),
        down: css('--down'),
        forecast: css('--accent'),
        muted: css('--muted')
    });
let chart = null;
function applyTheme(theme) {
    if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    document.getElementById('btn-theme')?.replaceChildren(icon(isDark(theme) ? 'sun' : 'moon', 18));
    chart?.setColors(colors());
}
function wireTheme() {
    let theme = readTheme();
    applyTheme(theme);
    document.getElementById('btn-theme')?.addEventListener('click', ()=>{
        theme = isDark(theme) ? 'light' : 'dark';
        try {
            const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
            localStorage.setItem(KEY, JSON.stringify({
                ...s,
                theme
            }));
        } catch  {}
        applyTheme(theme);
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', ()=>applyTheme(theme));
}
function wireNav() {
    const toggle = document.getElementById('nav-toggle');
    const nav = document.getElementById('site-nav');
    if (!toggle || !nav) return;
    const set = (open)=>{
        document.body.classList.toggle('nav-open', open);
        toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', ()=>set(!document.body.classList.contains('nav-open')));
    nav.addEventListener('click', (e)=>{
        if (e.target.closest('a')) set(false);
    });
}
async function demo() {
    const el = document.getElementById('demo-chart');
    if (!el) return;
    const d = await (await fetch('/demo.json')).json();
    figures(d);
    const candles = d.candles.map(([t, o, h, l, c, v])=>({
            t: t,
            o: o,
            h: h,
            l: l,
            c: c,
            v: v,
            a: 0
        }));
    const anchor = candles[candles.length - 1];
    const stats = fromKronos({
        paths: d.paths.map((p)=>Float32Array.from(p))
    }, d.times, anchor);
    const f = {
        id: 1,
        model: 'kronos:mini',
        family: 'kronos',
        label: brand.model,
        times: d.times,
        anchor,
        ms: 0,
        settings: {},
        ...stats
    };
    chart = new ForecastChart(el, colors(), {
        bands: true,
        paths: true,
        meanCandles: false,
        median: true,
        volume: false,
        log: false,
        localTime: false
    }, {
        wheel: false
    });
    chart.setCandles(candles, true);
    const show = ()=>{
        chart.setForecast(f, []);
        chart.focus();
    };
    new IntersectionObserver((entries, io)=>{
        if (entries.some((e)=>e.isIntersecting)) {
            io.disconnect();
            show();
        }
    }).observe(el);
    const s = summarize(f);
    const up = Math.round(s.pUp * 100);
    document.getElementById('demo-foot')?.replaceChildren(...[
        [
            t('Mediana a 48 h'),
            fmtPrice(s.endMedian)
        ],
        [
            t('Variación prevista'),
            fmtPct(s.changePct)
        ],
        [
            t('80 % de los escenarios'),
            t('{a} a {b}', {
                a: fmtPct((s.endLo / s.last - 1) * 100, 1),
                b: fmtPct((s.endHi / s.last - 1) * 100, 1)
            })
        ],
        [
            t('Escenarios al alza'),
            `${up} %`
        ]
    ].map(([k, v])=>{
        const div = document.createElement('div');
        const a = document.createElement('span');
        const b = document.createElement('b');
        a.textContent = k;
        b.textContent = v;
        div.append(a, b);
        return div;
    }));
}
function figures(d) {
    const run = (id, f)=>{
        const host = document.getElementById(id);
        if (!host) return;
        try {
            f(host);
        } catch  {
            host.closest('figure')?.remove();
        }
    };
    run('fig-tokens', (h)=>tokensFigure(h, d));
    run('fig-paths', (h)=>pathsFigure(h, document.getElementById('fig-paths-controls'), d));
    run('fig-work', (h)=>workFigure(h, d));
    run('fig-backtest', (h)=>backtestFigure(h, document.getElementById('fig-backtest-stats'), d));
}
function wireReveal() {
    const selector = [
        '.landing-hero h1',
        '.lead',
        '.hero-actions',
        '.figure',
        '.block h2',
        '.block .intro',
        '.block-body > p',
        '.defs > div',
        '.numbered li',
        '.fig',
        '.shot',
        'table.plain',
        '.faq details',
        '.closing',
        '.doc h1',
        '.doc .updated',
        '.doc .wrap > h2',
        '.doc .wrap > p',
        '.doc .wrap > ul',
        '.doc .card',
        '.foot-grid > div',
        '.foot-bottom'
    ].join(',');
    const items = [
        ...document.querySelectorAll(selector)
    ];
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window);
    const show = (el)=>{
        el.classList.add('in');
        if (el.matches('.fig, .figure')) el.classList.add('play');
    };
    if (still) {
        items.forEach(show);
        return;
    }
    const io = new IntersectionObserver((entries)=>{
        let n = 0;
        for (const e of entries){
            if (!e.isIntersecting) continue;
            const el = e.target;
            el.style.setProperty('--rv-delay', `${Math.min(n++, 6) * 70}ms`);
            show(el);
            io.unobserve(el);
        }
    }, {
        rootMargin: '0px 0px -6% 0px',
        threshold: 0.08
    });
    for (const el of items)io.observe(el);
    const atEnd = ()=>{
        if (innerHeight + scrollY < document.documentElement.scrollHeight - 4) return;
        for (const el of items)if (!el.classList.contains('in')) show(el);
        removeEventListener('scroll', atEnd);
    };
    addEventListener('scroll', atEnd, {
        passive: true
    });
}
hydrateIcons();
wireTheme();
wireNav();
wireReveal();
void demo().catch(()=>document.querySelector('.figure')?.remove());
