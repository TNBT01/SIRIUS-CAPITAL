import { brand, filename } from './brand.js';
import { connection } from './connection.js';

import { backtestView } from './nifty/history.js';
import { clock } from './nifty/live.js';

import { NiftyPanel } from './nifty/panel.js';
import { STEP, backtestEnds } from './nifty/core.js';
import { ForecastChart } from './chart.js';
import { parseCsv } from './data/csv.js';
import { INTERVAL_MS, SOURCES, fetchCandles, sourceById, subscribe } from './data/sources.js';
import { CancelError, Engine } from './engine/client.js';
import { allFiles, fetchModel, isCached, loadManifest, removeCached } from './engine/store.js';
import { fromKronos, score, summarize, targetOdds } from './forecast.js';
import { DEFAULTS, loadSettings, saveSettings, shareUrl } from './settings.js';

import { $, download, fmtBytes, fmtCompact, fmtDuration, fmtNum, fmtPct, fmtPrice, fmtTime, h, toast } from './ui/dom.js';
import { hydrateIcons, icon } from './ui/icons.js';
import { enhanceCombo, enhanceSelect } from './ui/select.js';
import { lang, locale, t } from './i18n.js';
const shared = location.hash.length > 1;
const S = loadSettings();
const requestedMode = new URLSearchParams(location.search).get('nifty');
const resumeNifty = S.source === 'nifty';
try {
    if (!shared && !requestedMode && !localStorage.getItem('sirius-base-settings-1')) S.source = 'nifty';
} catch  {
    if (!shared) S.source = 'nifty';
}
if (requestedMode === 'live' || requestedMode === 'demo' || requestedMode === 'replay') S.source = 'nifty';
function initialNiftyMode() {
    if (requestedMode === 'live' || requestedMode === 'replay' || requestedMode === 'demo') return requestedMode;
    try {
        const chosen = sessionStorage.getItem('sirius-nifty-mode');
        if (chosen === 'live' || chosen === 'replay') return chosen;
    } catch  {}
    return 'demo';
}
let mode = initialNiftyMode();
function rememberMode() {
    try {
        sessionStorage.setItem('sirius-nifty-mode', mode);
        const url = new URL(location.href);
        if (indexMode()) url.searchParams.set('nifty', mode);
        else url.searchParams.delete('nifty');
        history.replaceState(null, '', url);
    } catch  {}
}
const indexMode = ()=>S.source === 'nifty';
let wasIndex = false;
let profileStarted = false;
function savedProfile(key) {
    try {
        return JSON.parse(localStorage.getItem(key) || '{}');
    } catch  {
        return {};
    }
}
const cryptoProfile = savedProfile('sirius-crypto-profile');
const profileKeys = [
    'lookback',
    'interval',
    'horizon',
    'includeOpen',
    'volume',
    'live',
    'autoPredict',
    'offset',
    'samples',
    'btSamples',
    'randomSeed',
    'seed',
    'paths',
    'btWindows',
    'batch',
    'temperature',
    'topP',
    'topK',
    'fastWindow',
    'btStride'
];
const indexProfile = savedProfile('sirius-index-profile');
if (resumeNifty) {
    for (const key of profileKeys)Object.assign(indexProfile, {
        [key]: S[key]
    });
}
function switchProfile() {
    if (indexMode() === wasIndex) {
        profileStarted = true;
        return;
    }
    if (indexMode()) {
        if (!resumeNifty || profileStarted) for (const key of profileKeys)Object.assign(cryptoProfile, {
            [key]: S[key]
        });
        Object.assign(S, {
            lookback: 150,
            model: 'kronos:base',
            samples: 20,
            paths: false,
            btWindows: 5,
            btSamples: 20,
            randomSeed: false,
            seed: 42,
            live: true,
            autoPredict: true
        }, indexProfile);
        Object.assign(S, {
            interval: '5m',
            symbol: 'NIFTY 50',
            horizon: 1,
            offset: 0,
            includeOpen: false,
            volume: false
        });
    } else {
        for (const key of profileKeys)Object.assign(indexProfile, {
            [key]: S[key]
        });
        Object.assign(S, cryptoProfile);
    }
    S.model = 'kronos:base';
    try {
        localStorage.setItem('sirius-crypto-profile', JSON.stringify({
            ...cryptoProfile,
            model: S.model
        }));
        localStorage.setItem('sirius-index-profile', JSON.stringify({
            ...indexProfile,
            model: S.model
        }));
    } catch  {}
    wasIndex = indexMode();
    profileStarted = true;
}
switchProfile();
if (resumeNifty) {
    for (const key of profileKeys)if (!(key in cryptoProfile)) Object.assign(cryptoProfile, {
        [key]: DEFAULTS[key]
    });
}
const engine = new Engine();
let manifest;
let chart;
let all = [];
let stepMs = INTERVAL_MS[S.interval];
let csv = null;
let unsubscribe = null;
let dataToken = 0;
let current = null;
let pinned = [];
let busy = false;
let booting = false;
let nextForecastId = 1;
let gpuLabel = '';
let cpuReason = 'nogpu';
let backtest = null;
const inMemory = new Set();
let testEngine = null;
let pendingAuto = false;
let lastNifty = null;
let loading = false;
let testEpoch = 0;
let viewEpoch = 0;
const nifty = new NiftyPanel({
    display (bar, label, tone, fresh, entries) {
        if (!$('sc-past').hidden) return;
        chart.live(bar, label, tone, fresh, entries);
    },
    review (bars, f) {
        chart.live(undefined, '', '', false, nifty.records);
        chart.setCandles(bars, true);
        f.id = nextForecastId++;
        showForecast(f);
        selectTab('summary');
    },
    bars (values, reset, fit) {
        if (!$('sc-past').hidden && !fit) {
            all = values;
            if (reset) lastNifty = nifty.restore();
            return;
        }
        all = values;
        if (reset) {
            viewEpoch++;
            current = lastNifty = nifty.restore();
            if (current) current.id = nextForecastId++;
            pinned = [];
            $('sc-past').hidden = true;
        }
        chart.setCandles(all, fit);
        chart.setForecast(current, pinned);
        if (fit && current) chart.focus();
        renderPrice();
        renderAll();
    },
    change (m) {
        if (m !== 'demo' && !document.body.hasAttribute('data-broker')) {
            const broker = document.getElementById('broker-button');
            if (broker) broker.click();
            else log('Open PRIVATE.cmd to connect Upstox.');
            return;
        }
        mode = m;
        rememberMode();
        void loadData();
    },
    auto: requestAuto,
    sync: syncButtons,
    log,
    quote (ltp) {
        if ($('price').textContent === (ltp ? fmtPrice(ltp) : 'Stale') && $('live-dot').hidden === !ltp) return;
        if (!ltp) {
            $('live-dot').hidden = true;
            $('trend').hidden = true;
            $('price').textContent = 'Stale';
            return;
        }
        $('live-dot').hidden = false;
        $('trend').hidden = false;
        $('price').textContent = fmtPrice(ltp);
        const up = ltp >= (all.at(-1)?.c ?? ltp);
        $('trend').className = 'trend ' + (up ? 'up' : 'down');
        $('trend').replaceChildren(icon(up ? 'arrowUp' : 'arrowDown', 15));
    }
});
function requestAuto() {
    if (!S.live || !S.autoPredict || S.offset !== 0 || csv) return;
    pendingAuto = true;
    flushAuto();
}
function flushAuto() {
    if (!pendingAuto || busy || loading || booting || !manifest) return;
    pendingAuto = false;
    if (S.live && S.autoPredict && S.offset === 0 && !csv && (!indexMode() || nifty.canRun)) void predict(true);
}
function refreshFields() {
    for (const [k, el] of inputs){
        const noEdit = indexMode() && ([
            'symbol',
            'interval',
            'includeOpen',
            'offset',
            'horizon',
            'volume',
            'localTime'
        ].includes(k) || (k === 'autoPredict' || k === 'live') && mode !== 'live');
        el.disabled = noEdit;
        const field = el.closest('.field');
        if (field) {
            field.classList.toggle('sc-disabled', noEdit);
            field.hidden = indexMode() && (k === 'localTime' || mode !== 'live' && (k === 'live' || k === 'autoPredict'));
        }
        if (el instanceof HTMLSelectElement) {
            setSelect(k, String(S[k]));
        } else if (el.type === 'checkbox') el.checked = Boolean(S[k]);
        else el.value = String(S[k]);
    }
    $('sc-switch').hidden = !indexMode();
    $('sc-switch').classList.toggle('sc-live', mode === 'live');
    $('sc-index').setAttribute('aria-pressed', String(indexMode()));
    $('sc-bitcoin').setAttribute('aria-pressed', String(!csv && S.source === 'binance' && S.symbol === 'BTCUSDT'));
    document.body.classList.toggle('sc-nifty', indexMode());
    updateHints();
}
function stopTest() {
    testEpoch++;
    testEngine?.stop();
    testEngine = null;
    if (backtest) backtest.running = false;
    $('sc-cancel-test').hidden = true;
    $('sc-test-progress').textContent = '';
    syncButtons();
}
function log(msg) {
    const el = $('log');
    el.textContent += `${new Date().toLocaleTimeString(locale)}  ${msg}\n`;
    el.scrollTop = el.scrollHeight;
}
function notice(msg) {
    const el = $('notice');
    el.hidden = !msg;
    $('notice-text').textContent = msg ?? '';
}
function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
function chartColors() {
    return {
        surface: cssVar('--surface'),
        text: cssVar('--text'),
        grid: cssVar('--grid'),
        border: cssVar('--border'),
        up: cssVar('--up'),
        down: cssVar('--down'),
        forecast: cssVar('--accent'),
        muted: cssVar('--muted')
    };
}
const viewOptions = ()=>({
        bands: S.bands,
        paths: S.paths,
        meanCandles: S.meanCandles,
        median: S.median,
        volume: S.volume,
        log: S.log,
        localTime: S.localTime,
        ist: indexMode()
    });
function modelInfo() {
    const m = manifest.models.base;
    const tok = manifest.tokenizers.tokbase;
    return {
        label: brand.model,
        maxContext: m.max_context,
        files: [
            tok.enc,
            tok.dec,
            m.lm,
            m.s2
        ],
        params: m.params,
        source: brand.engine
    };
}
function contextBase() {
    const last = all[all.length - 1];
    if (!last || csv || indexMode() || S.includeOpen) return all;
    return last.t + stepMs > Date.now() ? all.slice(0, -1) : all;
}
const pairLabel = ()=>indexMode() ? 'NIFTY 50 · Spot index · 5m' : csv ? csv.name : `${S.symbol} · ${S.interval} · ${sourceById(S.source).name}`;
const inputs = new Map();
const selectSync = new Map();
let symbolList = [];
function setSelect(key, value) {
    inputs.get(key).value = value;
    selectSync.get(key)?.();
}
const hints = new Map();
const SECTIONS = [
    {
        title: t('Datos'),
        icon: 'database',
        open: true,
        fields: [
            {
                key: 'source',
                label: t('Fuente'),
                kind: 'select',
                options: ()=>[
                        ...SOURCES.map((s)=>[
                                s.id,
                                s.name
                            ]),
                        [
                            'nifty',
                            'NIFTY 50'
                        ],
                        [
                            'csv',
                            t('Archivo CSV')
                        ]
                    ]
            },
            {
                key: 'symbol',
                label: t('Par'),
                kind: 'text'
            },
            {
                key: 'interval',
                label: t('Intervalo'),
                kind: 'select',
                options: ()=>indexMode() ? [
                        [
                            '5m',
                            '5m'
                        ]
                    ] : csv ? [
                        [
                            S.interval,
                            t('del archivo')
                        ]
                    ] : sourceById(S.source).intervals.map((i)=>[
                            i,
                            i
                        ])
            },
            {
                key: 'lookback',
                label: t('Velas de contexto'),
                kind: 'number',
                min: 32,
                max: 2048,
                step: 16,
                hint: 'lookback'
            },
            {
                key: 'includeOpen',
                label: t('Usar la vela en curso'),
                kind: 'check'
            },
            {
                key: 'live',
                label: t('Actualizar en directo'),
                kind: 'check'
            }
        ],
        extra: ()=>[
                h('div', {
                    class: 'field wide'
                }, h('label', {
                    for: 'csv-file'
                }, t('Cargar CSV propio')), h('input', {
                    id: 'csv-file',
                    type: 'file',
                    accept: '.csv,text/csv',
                    hidden: true,
                    onchange: onCsv
                }), h('div', {
                    class: 'filepick'
                }, h('button', {
                    type: 'button',
                    class: 'btn small',
                    onclick: ()=>$('csv-file').click()
                }, icon('upload', 14), t('Elegir archivo')), h('span', {
                    id: 'csv-name'
                }, t('Ninguno'))), h('div', {
                    class: 'hint'
                }, t('Columnas: timestamps, open, high, low, close y, si las hay, volume y amount.')))
            ]
    },
    {
        title: t('Modelo'),
        icon: 'cpu',
        open: true,
        fields: [
            {
                key: 'backend',
                label: t('Motor'),
                kind: 'select',
                options: ()=>[
                        [
                            'auto',
                            t('Automático')
                        ],
                        [
                            'webgpu',
                            'WebGPU'
                        ],
                        [
                            'wasm',
                            t('CPU (WASM)')
                        ]
                    ]
            },
            {
                key: 'threads',
                label: t('Hilos de CPU'),
                kind: 'number',
                min: 0,
                max: 32,
                step: 1,
                hint: 'threads'
            }
        ]
    },
    {
        title: t('Predicción'),
        icon: 'activity',
        open: true,
        fields: [
            {
                key: 'horizon',
                label: t('Horizonte (velas)'),
                kind: 'number',
                min: 1,
                max: 512,
                step: 1,
                hint: 'horizon'
            },
            {
                key: 'samples',
                label: t('Trayectorias'),
                kind: 'number',
                min: 1,
                max: 256,
                step: 1,
                hint: 'samples'
            },
            {
                key: 'batch',
                label: t('En paralelo'),
                kind: 'number',
                min: 1,
                max: 64,
                step: 1
            },
            {
                key: 'temperature',
                label: t('Temperatura'),
                kind: 'number',
                min: 0.1,
                max: 2,
                step: 0.05
            },
            {
                key: 'topP',
                label: 'Top-p',
                kind: 'number',
                min: 0.05,
                max: 1,
                step: 0.01
            },
            {
                key: 'topK',
                label: t('Top-k (0 = sin límite)'),
                kind: 'number',
                min: 0,
                max: 1024,
                step: 1
            },
            {
                key: 'randomSeed',
                label: t('Semilla aleatoria'),
                kind: 'check'
            },
            {
                key: 'seed',
                label: t('Semilla'),
                kind: 'number',
                min: 0,
                max: 4294967295,
                step: 1
            },
            {
                key: 'fastWindow',
                label: t('Modo rápido con contexto largo'),
                kind: 'check',
                hint: 'fastWindow'
            },
            {
                key: 'offset',
                label: t('Velas atrás (0 = ahora)'),
                kind: 'number',
                min: 0,
                max: 5000,
                step: 1,
                hint: 'offset'
            },
            {
                key: 'autoPredict',
                label: t('Predecir al cerrar cada vela'),
                kind: 'check'
            }
        ]
    },
    {
        title: t('Vista'),
        icon: 'eye',
        open: false,
        fields: [
            {
                key: 'median',
                label: t('Mediana'),
                kind: 'check'
            },
            {
                key: 'bands',
                label: t('Bandas de percentiles'),
                kind: 'check'
            },
            {
                key: 'paths',
                label: t('Trayectorias'),
                kind: 'check'
            },
            {
                key: 'meanCandles',
                label: t('Velas medias'),
                kind: 'check'
            },
            {
                key: 'volume',
                label: t('Volumen'),
                kind: 'check'
            },
            {
                key: 'log',
                label: t('Escala logarítmica'),
                kind: 'check'
            },
            {
                key: 'localTime',
                label: t('Hora local (si no, UTC)'),
                kind: 'check'
            }
        ]
    },
    {
        title: brand.backtest,
        icon: 'history',
        open: false,
        fields: [
            {
                key: 'btWindows',
                label: t('Ventanas'),
                kind: 'number',
                min: 1,
                max: 100,
                step: 1
            },
            {
                key: 'btStride',
                label: t('Separación (0 = horizonte)'),
                kind: 'number',
                min: 0,
                max: 2000,
                step: 1
            },
            {
                key: 'btSamples',
                label: t('Trayectorias por ventana'),
                kind: 'number',
                min: 1,
                max: 64,
                step: 1
            }
        ],
        extra: ()=>[
                h('div', {
                    class: 'hint',
                    id: 'sc-test-progress',
                    role: 'status'
                }),
                h('button', {
                    id: 'sc-cancel-test',
                    type: 'button',
                    class: 'btn danger',
                    hidden: true,
                    onclick: ()=>{
                        stopTest();
                        renderBacktest();
                    }
                }, 'Stop backtest'),
                h('button', {
                    id: 'btn-backtest',
                    class: 'btn',
                    style: 'justify-self:start',
                    onclick: ()=>void runBacktest()
                }, icon('play', 12), t('Ejecutar backtest')),
                h('div', {
                    class: 'hint'
                }, t('Repite la predicción en puntos del pasado y la compara con lo que ocurrió. Usa el modelo, el contexto y el horizonte actuales.'))
            ]
    }
];
function fillSelect(key) {
    const el = inputs.get(key);
    const field = SECTIONS.flatMap((s)=>s.fields).find((f)=>f.key === key);
    const opts = field.options();
    el.replaceChildren(...opts.map(([v, label])=>h('option', {
            value: v
        }, label)));
    if (!opts.some(([v])=>v === S[key])) S[key] = opts[0][0];
    el.value = String(S[key]);
    selectSync.get(key)?.();
}
function stepper(input) {
    const bump = (dir)=>()=>{
            if (input.disabled) return;
            if (dir > 0) input.stepUp();
            else input.stepDown();
            input.dispatchEvent(new Event('change'));
        };
    return h('div', {
        class: 'num'
    }, h('button', {
        type: 'button',
        tabIndex: -1,
        'aria-label': t('Menos'),
        onclick: bump(-1)
    }, icon('minus', 14)), input, h('button', {
        type: 'button',
        tabIndex: -1,
        'aria-label': t('Más'),
        onclick: bump(1)
    }, icon('plus', 14)));
}
function buildControls() {
    const root = h('div', {
        class: 'side-scroll'
    });
    $('controls').append(root);
    let openState = {};
    try {
        openState = JSON.parse(localStorage.getItem('kronos-sections') ?? '{}');
    } catch  {}
    for (const sec of SECTIONS){
        const fields = h('div', {
            class: 'fields'
        });
        for (const f of sec.fields){
            const id = `f-${f.key}`;
            let input;
            let control;
            if (f.kind === 'select') control = input = h('select', {
                id
            });
            else if (f.kind === 'check') control = input = h('input', {
                id,
                type: 'checkbox',
                class: 'switch',
                role: 'switch',
                checked: S[f.key]
            });
            else if (f.kind === 'number') {
                input = h('input', {
                    id,
                    type: 'number',
                    min: f.min,
                    max: f.max,
                    step: f.step,
                    value: String(S[f.key]),
                    inputMode: 'decimal'
                });
                control = stepper(input);
            } else control = input = h('input', {
                id,
                type: 'text',
                class: 'input',
                value: String(S[f.key]),
                spellcheck: false,
                autocomplete: 'off'
            });
            inputs.set(f.key, input);
            input.addEventListener('change', ()=>onInput(f, input));
            const row = h(f.kind === 'check' ? 'label' : 'div', {
                class: `field${f.kind === 'check' ? ' check' : f.key === 'model' ? ' wide' : ''}`
            }, f.kind === 'check' ? h('span', {}, f.label) : h('label', {
                for: id
            }, f.label), control);
            if (f.hint) {
                const hint = h('div', {
                    class: 'hint'
                });
                hints.set(f.hint, hint);
                row.append(hint);
            }
            fields.append(row);
        }
        for (const el of sec.extra?.() ?? [])fields.append(el);
        const acc = h('section', {
            class: `acc${openState[sec.icon] ?? sec.open ? ' open' : ''}`
        });
        const head = h('button', {
            type: 'button',
            class: 'acc-head',
            'aria-expanded': String(acc.classList.contains('open'))
        }, h('span', {
            class: 'acc-ico'
        }, icon(sec.icon, 15)), h('span', {
            class: 'title'
        }, sec.title), (()=>{
            const c = icon('chevronDown', 16);
            c.classList.add('chev');
            return c;
        })());
        head.addEventListener('click', ()=>{
            const open = acc.classList.toggle('open');
            head.setAttribute('aria-expanded', String(open));
            openState[sec.icon] = open;
            try {
                localStorage.setItem('kronos-sections', JSON.stringify(openState));
            } catch  {}
        });
        acc.append(head, h('div', {
            class: 'acc-body'
        }, h('div', {
            class: 'acc-inner'
        }, fields)));
        root.append(acc);
    }
    for (const f of SECTIONS.flatMap((s)=>s.fields)){
        if (f.kind !== 'select') continue;
        selectSync.set(f.key, enhanceSelect(inputs.get(f.key)));
        fillSelect(f.key);
    }
    const symbol = inputs.get('symbol');
    enhanceCombo(symbol, ()=>symbolList);
    symbol.addEventListener('focus', ()=>void loadSymbols());
}
function onInput(f, input) {
    let value;
    if (f.kind === 'check') value = input.checked;
    else if (f.kind === 'number') {
        const n = Number(input.value);
        const clamped = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, Number.isFinite(n) ? n : DEFAULTS[f.key]));
        value = f.step && Number.isInteger(f.step) && f.step >= 1 ? Math.round(clamped) : clamped;
        input.value = String(value);
    } else value = f.key === 'symbol' ? input.value.trim().toUpperCase() : input.value;
    if (f.key === 'symbol') input.value = String(value);
    S[f.key] = value;
    saveSettings(S);
    void onChange(f.key);
}
async function onChange(key) {
    switch(key){
        case 'source':
            if (S.source === 'csv' && !csv) {
                toast(t('Elige un archivo CSV más abajo'));
                S.source = wasIndex ? 'nifty' : DEFAULTS.source;
                setSelect('source', S.source);
                saveSettings(S);
                return;
            }
            if (S.source !== 'csv') {
                csv = null;
                switchProfile();
                S.symbol = indexMode() ? 'NIFTY 50' : sourceById(S.source).defaultSymbol;
                inputs.get('symbol').value = S.symbol;
                symbolsFor = '';
                symbolList = [];
                $('csv-name').textContent = t('Ninguno');
            }
            fillSelect('interval');
            rememberMode();
            saveSettings(S);
            await loadData();
            break;
        case 'symbol':
        case 'interval':
            await loadData();
            break;
        case 'live':
            if (indexMode()) {
                await loadData();
                break;
            }
            wireLive();
            break;
        case 'autoPredict':
            if (S.autoPredict && indexMode() && nifty.live && nifty.canRun) requestAuto();
            break;
        case 'backend':
        case 'threads':
            await startEngine();
            break;
        case 'bands':
        case 'paths':
        case 'meanCandles':
        case 'median':
        case 'volume':
        case 'log':
        case 'localTime':
            chart.setView(viewOptions());
            renderLegend();
            renderTable();
            break;
        default:
            updateHints();
    }
}
function updateHints() {
    const threadsRow = inputs.get('threads')?.closest('.field');
    if (threadsRow) threadsRow.hidden = engine.backend !== 'wasm';
    if (!manifest) return;
    const info = modelInfo();
    hints.get('lookback').textContent = S.lookback > info.maxContext ? t('Este modelo usará las últimas {n}.', {
        n: info.maxContext
    }) : '';
    hints.get('threads').textContent = engine.backend === 'wasm' ? t('0 = automático. En uso: {n}.', {
        n: engine.threads
    }) : t('0 = automático. Solo se aplica al motor de CPU.');
    hints.get('samples').textContent = t('Más trayectorias dan bandas más estables y tardan más.');
    hints.get('horizon').textContent = '';
    hints.get('offset').textContent = S.offset > 0 ? t('Predice desde el pasado y compara con lo ocurrido.') : '';
    const overflow = Math.min(S.lookback, info.maxContext) + S.horizon > info.maxContext;
    hints.get('fastWindow').textContent = !overflow ? t('Sin efecto ahora: contexto y horizonte caben en las {n} velas del modelo.', {
        n: info.maxContext
    }) : S.fastWindow ? t('Más rápido, pero el modelo ve hasta 64 velas menos de historia y el resultado se aparta del modelo de referencia.') : t('Exacto como el modelo de referencia, pero cada vela pasado el límite recalcula todo el contexto y tarda más.');
    for (const k of [
        'samples',
        'batch',
        'temperature',
        'topP',
        'topK',
        'seed',
        'randomSeed',
        'fastWindow'
    ])inputs.get(k).disabled = k === 'seed' && S.randomSeed;
    for (const k of [
        'symbol',
        'interval',
        'live',
        'includeOpen'
    ])inputs.get(k).disabled = !!csv || indexMode() && (k !== 'live' || mode !== 'live');
    for (const sync of selectSync.values())sync();
}
let symbolsFor = '';
async function loadSymbols() {
    if (csv || indexMode() || symbolsFor === S.source) return;
    symbolsFor = S.source;
    try {
        const list = await sourceById(S.source).symbols();
        list.sort((a, b)=>b.volume - a.volume);
        symbolList = list.map((s)=>s.symbol);
        inputs.get('symbol').refreshSuggestions?.();
    } catch (e) {
        symbolsFor = '';
        log(t('No se pudo cargar la lista de pares: {e}', {
            e: e.message
        }));
    }
}
async function loadData(minCount = 0) {
    const token = ++dataToken;
    if (!minCount) {
        selectTab('summary');
        stopTest();
        pendingAuto = false;
        viewEpoch++;
        nifty.close();
        current = lastNifty = null;
        backtest = null;
        pinned = [];
        $('sc-past').hidden = true;
        all = [];
        chart.instrument(indexMode() ? 'nifty-' + mode : csv ? csv.name + ':' + csv.stepMs : [
            S.source,
            S.symbol,
            S.interval
        ].join(':'));
        chart.setCandles([], true);
        chart.setForecast(null, []);
        $('price').textContent = '—';
        $('trend').hidden = true;
        $('live-dot').hidden = true;
        refreshFields();
        chart.setView(viewOptions());
        renderAll();
    }
    loading = true;
    syncButtons();
    unsubscribe?.();
    unsubscribe = null;
    notice(null);
    try {
        if (indexMode()) {
            stepMs = STEP;
            $('pair').textContent = pairLabel();
            await nifty.open(mode, S.live);
            return;
        }
        if (csv) {
            all = csv.candles;
            stepMs = csv.stepMs;
        } else {
            stepMs = INTERVAL_MS[S.interval];
            const want = Math.max(1000, minCount, S.lookback + S.offset + S.horizon + 50);
            $('pair').textContent = `${S.symbol} · ${t('cargando')}`;
            try {
                const data = await fetchCandles(sourceById(S.source), S.symbol, S.interval, want);
                if (token !== dataToken) return;
                if (data.length < 34) throw new Error(t('Solo hay {n} velas para {s}', {
                    n: data.length,
                    s: S.symbol
                }));
                all = data;
                log(t('{n} velas de {s} {i} ({src})', {
                    n: data.length,
                    s: S.symbol,
                    i: S.interval,
                    src: sourceById(S.source).name
                }));
            } catch (e) {
                if (token !== dataToken) return;
                $('pair').textContent = pairLabel();
                notice(t('No se pudieron cargar las velas de {s}: {e}', {
                    s: S.symbol,
                    e: e.message
                }));
                log(t('Error de datos: {e}', {
                    e: e.message
                }));
                return;
            }
        }
        if (minCount === 0) {
            current = null;
            pinned = [];
            backtest = null;
        }
        $('pair').textContent = pairLabel();
        chart.setCandles(all, minCount === 0);
        chart.setForecast(current, pinned);
        renderPrice();
        renderAll();
        wireLive();
    } finally{
        if (token === dataToken) {
            loading = false;
            syncButtons();
            flushAuto();
        }
    }
}
function wireLive() {
    unsubscribe?.();
    unsubscribe = null;
    const on = S.live && !csv && all.length > 0;
    $('live-dot').hidden = !on;
    if (!on) {
        chart.live(undefined, '', '', false, []);
        return;
    }
    const emptyHistory = [];
    const updateTime = ()=>{
        const now = Date.now(), last = all.at(-1);
        if (!last) return;
        const interval = clock(now, stepMs, last.t);
        const forming = last.t === interval.start;
        chart.live(undefined, forming ? interval.text : 'STALE DATA', forming ? interval.tone : '', forming, emptyHistory);
        $('live-dot').hidden = !forming;
    };
    const pulse = window.setInterval(updateTime, 1000);
    updateTime();
    const token = dataToken;
    const stop = subscribe(sourceById(S.source), S.symbol, S.interval, (c)=>{
        if (token !== dataToken) return;
        const last = all[all.length - 1];
        if (c.t < last.t) return;
        const isNew = c.t > last.t;
        if (isNew) all.push(c);
        else all[all.length - 1] = c;
        chart.updateLast(c);
        updateTime();
        renderPrice();
        if (isNew) {
            renderAll();
            requestAuto();
        }
    });
    unsubscribe = ()=>{
        clearInterval(pulse);
        stop();
    };
}
function renderPrice() {
    const last = all[all.length - 1];
    const prev = all[all.length - 2];
    if (!last) return;
    $('price').textContent = fmtPrice(last.c);
    const up = !prev || last.c >= prev.c;
    const trend = $('trend');
    if (trend.hidden || trend.classList.contains('up') !== up) {
        trend.hidden = false;
        trend.className = `trend ${up ? 'up' : 'down'}`;
        trend.replaceChildren(icon(up ? 'arrowUp' : 'arrowDown', 15));
    }
}
async function onCsv(ev) {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
        const parsed = parseCsv(await file.text());
        csv = {
            name: file.name,
            ...parsed
        };
        S.source = 'csv';
        switchProfile();
        S.symbol = DEFAULTS.symbol;
        setSelect('source', 'csv');
        $('csv-name').textContent = file.name;
        fillSelect('interval');
        updateHints();
        log(t('CSV «{f}»: {n} velas, intervalo {d}', {
            f: file.name,
            n: parsed.candles.length,
            d: fmtDuration(parsed.stepMs)
        }));
        await loadData();
    } catch (e) {
        notice(e.message);
    }
}
async function startEngine() {
    booting = true;
    syncButtons();
    try {
        await chooseAndBoot();
    } finally{
        booting = false;
        syncButtons();
        flushAuto();
    }
}
function syncButtons() {
    $('btn-predict').disabled = busy || booting || loading || !manifest || !all.length || indexMode() && !nifty.canRun;
    const bt = document.getElementById('btn-backtest');
    if (bt) bt.disabled = Boolean(testEngine) || booting || loading || !manifest || !all.length;
}
async function chooseAndBoot() {
    let backend = 'wasm';
    gpuLabel = '';
    cpuReason = S.backend === 'wasm' ? 'user' : 'nogpu';
    if (S.backend !== 'wasm') {
        try {
            const adapter = await navigator.gpu?.requestAdapter() ?? (navigator.gpu ? await new Promise((r)=>setTimeout(()=>r(navigator.gpu.requestAdapter()), 400)) : null);
            if (adapter) {
                const info = adapter.info;
                gpuLabel = [
                    info?.vendor,
                    info?.architecture
                ].filter(Boolean).join(' ');
                const software = info?.isFallbackAdapter || /swiftshader|llvmpipe|lavapipe|software/i.test(`${gpuLabel} ${info?.description ?? ''}`);
                if (!software || S.backend === 'webgpu') backend = 'webgpu';
                else cpuReason = 'software';
                if (backend === 'wasm') log(t('WebGPU solo está disponible por software en este equipo; se usa la CPU.'));
            }
        } catch  {}
        if (backend === 'wasm' && S.backend === 'webgpu') notice(t('Este navegador no ofrece WebGPU. Se usa la CPU (WASM), que es más lenta.'));
    }
    await bootEngine(backend);
}
function renderEngine(v) {
    const btn = $('engine-btn');
    const pop = $('engine-pop');
    btn.dataset.state = v.state;
    btn.replaceChildren(icon(v.state === 'gpu' ? 'zap' : 'cpu', 18), h('span', {
        class: 'engine-dot'
    }));
    const title = v.state === 'gpu' ? t('Usando la tarjeta gráfica') : v.state === 'cpu' ? t('Usando la CPU') : v.state === 'boot' ? t('Iniciando el motor…') : t('Motor no disponible');
    btn.setAttribute('aria-label', `${t('Motor de inferencia')}: ${title}`);
    const rows = [];
    let note = '';
    if (v.state === 'gpu') {
        rows.push([
            t('Motor'),
            'WebGPU'
        ]);
        if (gpuLabel) rows.push([
            t('Tarjeta'),
            gpuLabel
        ]);
        note = t('La forma más rápida de ejecutar los modelos en este equipo.');
    } else if (v.state === 'cpu') {
        rows.push([
            t('Motor'),
            'WebAssembly'
        ], [
            t('Hilos'),
            String(v.threads ?? 1)
        ]);
        note = ({
            user: t('Elegido en los ajustes.'),
            software: t('Este equipo solo ofrece WebGPU por software, que sería más lento que la CPU.'),
            nogpu: t('Este navegador no ofrece WebGPU. Funciona igual, algo más despacio.'),
            fallback: t('WebGPU dio un error en este equipo y se cambió a la CPU.')
        })[cpuReason];
        if (!crossOriginIsolated) note += ` ${t('(sin aislamiento de origen: un solo hilo)')}`;
    } else if (v.state === 'error') {
        note = v.error ?? '';
    } else {
        note = t('Preparando WebAssembly y comprobando si hay WebGPU.');
    }
    const change = h('button', {
        type: 'button',
        class: 'btn small'
    }, t('Cambiar motor'));
    change.addEventListener('click', ()=>{
        pop.classList.remove('open');
        if (matchMedia('(max-width: 920px)').matches) document.body.classList.add('drawer-open');
        const field = document.getElementById('f-backend-btn');
        const acc = field?.closest('.acc');
        if (acc && !acc.classList.contains('open')) acc.querySelector('.acc-head')?.click();
        setTimeout(()=>{
            field?.scrollIntoView({
                block: 'center',
                behavior: 'smooth'
            });
            field?.focus({
                preventScroll: true
            });
        }, 350);
    });
    const parts = [
        h('div', {
            class: 'engine-title'
        }, h('span', {
            class: 'engine-dot',
            'data-state': v.state
        }), title),
        ...rows.map(([k, val])=>h('div', {
                class: 'engine-row'
            }, h('span', {}, k), h('b', {}, val)))
    ];
    if (note) parts.push(h('p', {
        class: 'engine-note'
    }, note));
    if (v.state !== 'boot') parts.push(change);
    pop.replaceChildren(...parts);
}
async function bootEngine(backend) {
    const cores = navigator.hardwareConcurrency || 4;
    const threads = S.threads > 0 ? S.threads : Math.min(8, Math.max(1, Math.floor(cores * 0.75)));
    inMemory.clear();
    renderEngine({
        state: 'boot'
    });
    try {
        const ready = await engine.start(backend, threads);
        renderEngine({
            state: ready.backend === 'webgpu' ? 'gpu' : 'cpu',
            threads: ready.threads
        });
        nifty.engineState('READY | ' + ready.backend.toUpperCase());
        const summary = ready.backend === 'webgpu' ? `WebGPU${gpuLabel ? ` · ${gpuLabel}` : ''}` : `CPU · ${ready.threads} ${ready.threads === 1 ? t('hilo') : t('hilos')}`;
        log(`${t('Motor')}: ${summary}${ready.backend === 'wasm' && !crossOriginIsolated ? ` ${t('(sin aislamiento de origen: un solo hilo)')}` : ''}`);
    } catch (e) {
        nifty.engineState('MODEL ERROR');
        renderEngine({
            state: 'error',
            error: e.message
        });
        notice(t('No se pudo iniciar el motor de inferencia: {e}', {
            e: e.message
        }));
    }
    updateHints();
    renderModels();
}
function progressEvents(prefix = '') {
    const fill = $('progress-fill');
    const text = $('progress-text');
    let t0 = 0;
    let first = 0;
    return {
        download (file, loaded, total, cached) {
            fill.style.width = `${loaded / total * 100}%`;
            text.textContent = cached ? prefix + t('Leyendo {f} de la caché…', {
                f: file
            }) : prefix + t('Descargando {f}: {a} de {b}', {
                f: file,
                a: fmtBytes(loaded),
                b: fmtBytes(total)
            });
        },
        progress (stage, done, total) {
            if (stage === 'compile') text.textContent = prefix + t('Preparando el modelo…');
            else if (stage === 'tokenize' || stage === 'context') {
                fill.style.width = '0%';
                text.textContent = prefix + t('Leyendo el contexto…');
            } else if (stage === 'decode') text.textContent = prefix + t('Convirtiendo a precios…');
            else {
                const now = performance.now();
                if (!t0) {
                    t0 = now;
                    first = done;
                }
                fill.style.width = `${done / total * 100}%`;
                const rate = (done - first) / Math.max(1, now - t0);
                const eta = rate > 0 ? (total - done) / rate : 0;
                text.textContent = `${prefix}${fmtNum(done / total * 100)} %${eta > 1500 ? ` · ${t('quedan {d}', {
                    d: fmtDuration(eta)
                })}` : ''}`;
            }
        }
    };
}
function setBusy(on) {
    busy = on;
    nifty.engineState(on ? 'GENERATING FORECAST' : 'READY | ' + engine.backend.toUpperCase());
    $('progress').hidden = !on;
    syncButtons();
    $('btn-cancel').hidden = !on;
    if (on) {
        $('progress-fill').style.width = '0%';
        $('progress-text').textContent = t('Preparando');
    }
}
async function runForecast(base, endIdx, samples, events, S, engine, stepMs) {
    const info = modelInfo();
    const look = Math.min(S.lookback, info.maxContext, endIdx);
    if (look < 32) throw new Error(t('No hay suficientes velas de contexto (mínimo 32)'));
    const ctx = base.slice(endIdx - look, endIdx);
    const anchor = ctx[ctx.length - 1];
    const times = Array.from({
        length: S.horizon
    }, (_, i)=>anchor.t + stepMs * (i + 1));
    const common = {
        id: nextForecastId++,
        model: 'kronos:base',
        family: 'kronos',
        label: info.label,
        times,
        anchor
    };
    const seed = S.randomSeed ? Math.floor(Math.random() * 2 ** 32) : S.seed;
    const params = {
        predLen: S.horizon,
        samples,
        batch: Math.min(S.batch, samples),
        temperature: S.temperature,
        topK: S.topK,
        topP: S.topP,
        seed,
        fastWindow: S.fastWindow
    };
    const { result, ms } = await engine.kronos('base', ctx, times, params, events);
    inMemory.add('kronos:base');
    return {
        ...common,
        ...fromKronos(result, times, anchor),
        ms,
        settings: {
            contexto: look,
            horizonte: S.horizon,
            trayectorias: samples,
            temperatura: S.temperature,
            top_p: S.topP,
            top_k: S.topK,
            semilla: seed,
            ...look + S.horizon > info.maxContext ? {
                ventana: S.fastWindow ? t('rápida') : t('exacta')
            } : {}
        }
    };
}
async function withFallback(job) {
    try {
        return await job();
    } catch (e) {
        if (e instanceof CancelError || engine.backend !== 'webgpu' || S.backend !== 'auto') throw e;
        log(t('WebGPU falló ({e}). Se reintenta en CPU.', {
            e: e.message
        }));
        notice(t('WebGPU dio un error en este equipo; se ha cambiado al motor de CPU, más lento.'));
        cpuReason = 'fallback';
        await bootEngine('wasm');
        return job();
    }
}
async function predict(automatic = false) {
    if (indexMode()) {
        if (busy || !nifty.canRun) return;
        return nifty.issue(()=>generate(automatic));
    }
    return generate(automatic);
}
async function generate(automatic) {
    if (busy || booting || loading || !manifest || indexMode() && !nifty.canRun) return;
    const token = dataToken, epoch = viewEpoch, snapshot = {
        ...S
    }, step = stepMs;
    const base = contextBase();
    const endIdx = base.length - S.offset;
    if (endIdx < 32) {
        if (!csv && S.offset > 0) {
            await loadData(S.lookback + S.offset + S.horizon + 50);
            if (contextBase().length - S.offset >= 32) return predict();
        }
        notice(t('No hay suficientes velas para esa combinación de contexto y «velas atrás».'));
        return;
    }
    setBusy(true);
    notice(null);
    try {
        const started = nifty.clock.now(), confirmedAt = nifty.confirmedAt;
        const f = await withFallback(()=>runForecast(base, endIdx, snapshot.samples, progressEvents(), snapshot, engine, step));
        const finished = nifty.clock.now();
        if (token !== dataToken) return;
        if (indexMode()) {
            Object.assign(f.settings, {
                automatic: automatic ? 1 : 0,
                backend: engine.backend,
                batch: Math.min(snapshot.batch, snapshot.samples),
                confirmedAt
            });
            const accepted = await nifty.accept(f, started, finished, automatic);
            if (!accepted || epoch !== viewEpoch) {
                log('Late forecast logged. Current chart preserved.');
                return;
            }
            lastNifty = f;
        } else if (S.live && S.autoPredict && pendingAuto) {
            log('A newer candle arrived. Updating the forecast.');
            return;
        }
        if (indexMode() && !$('sc-past').hidden) return;
        current = f;
        chart.setForecast(current, pinned);
        if (!automatic && !indexMode()) chart.focus();
        log(`${f.label}: ${t('{n} velas', {
            n: f.times.length
        })}${f.samples ? ` × ${t('{n} trayectorias', {
            n: f.samples
        })}` : ''} ${t('en {d}', {
            d: fmtDuration(f.ms)
        })}`);
        renderAll();
    } catch (e) {
        if (e instanceof CancelError) log(t('Predicción cancelada'));
        else {
            notice('Forecast failed · ' + e.message);
            log(`Error: ${e.message}`);
        }
    } finally{
        setBusy(false);
        renderModels();
        flushAuto();
    }
}
async function runBacktest() {
    if (testEngine || booting || loading || !manifest) return;
    const config = {
        ...S
    }, stride = config.btStride || config.horizon, info = modelInfo(), step = stepMs;
    const look = Math.min(config.lookback, info.maxContext);
    const need = look + config.horizon + (config.btWindows - 1) * stride + 2;
    const epoch = ++testEpoch;
    const worker = testEngine = new Engine();
    const run = {
        rows: [],
        model: info.label,
        running: true
    };
    backtest = run;
    const progress = $('sc-test-progress');
    $('sc-cancel-test').hidden = false;
    selectTab('backtest');
    renderBacktest();
    syncButtons();
    notice(null);
    try {
        let base = !csv && !indexMode() ? all.filter((c)=>c.t + step <= Date.now()) : contextBase().slice();
        if (!csv && !indexMode() && base.length < need) {
            const fetched = await fetchCandles(sourceById(config.source), config.symbol, config.interval, need + 50);
            if (epoch !== testEpoch) return;
            base = fetched.filter((c)=>c.t + step <= Date.now());
        }
        const ends = indexMode() ? backtestEnds(base, look, config.btWindows, stride) : Array.from({
            length: config.btWindows
        }, (_, i)=>base.length - config.horizon - i * stride).filter((end)=>end >= 32).reverse();
        if (!ends.length) throw Error('Insufficient complete history for this context and horizon.');
        if (ends.length < config.btWindows) log('Available windows: ' + ends.length);
        const actual = new Map(base.map((c)=>[
                c.t,
                c
            ]));
        progress.textContent = 'Preparing separate backtest worker…';
        await worker.start('wasm', Math.min(3, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 3))));
        for (const [i, end] of ends.entries()){
            if (epoch !== testEpoch) return;
            progress.textContent = 'Window ' + (i + 1) + ' of ' + ends.length + ' · CPU';
            while(busy || pendingAuto && S.autoPredict && S.live && !loading && !booting){
                await new Promise((resolve)=>setTimeout(resolve, 100));
                if (epoch !== testEpoch) return;
            }
            const f = await runForecast(base, end, config.btSamples, {}, config, worker, step);
            if (epoch !== testEpoch) return;
            const sc = score(f, actual);
            if (sc) run.rows.push({
                forecast: f,
                score: sc
            });
            renderBacktest();
        }
        log(brand.backtest + ' · ' + info.label + ' · ' + run.rows.length + ' windows');
    } catch (e) {
        if (epoch === testEpoch && !(e instanceof CancelError)) {
            notice('Backtest: ' + e.message);
            log(e.message);
        }
    } finally{
        if (epoch === testEpoch) {
            stopTest();
            renderBacktest();
            void renderModels();
        }
    }
}
function renderAll() {
    renderLegend();
    renderSummary();
    renderTable();
    renderBacktest();
    $('btn-pin').disabled = !current || pinned.length >= 2 || indexMode();
    $('btn-pin').hidden = indexMode();
    $('btn-clear').hidden = indexMode();
    $('btn-clear').disabled = !current && !pinned.length;
    $('btn-export').disabled = !current;
}
function pct(level) {
    return `p${Math.round(level * 100)}`;
}
function renderLegend() {
    const el = $('legend');
    const items = [];
    const f = current;
    if (f) {
        items.push(h('span', {}, (document.documentElement.lang === 'es' ? 'Pronostico' : 'Forecast') + ' | ' + brand.model));
        if (S.median) items.push(h('span', {}, h('i', {
            class: 'line',
            style: 'border-color: var(--accent)'
        }), t('Mediana')));
        if (S.bands) {
            items.push(h('span', {}, h('i', {
                style: 'background: var(--accent); opacity: .22'
            }), `${pct(f.levels[f.outer.lo])}–${pct(f.levels[f.outer.hi])}`));
            items.push(h('span', {}, h('i', {
                style: 'background: var(--accent); opacity: .45'
            }), `${pct(f.levels[f.inner.lo])}–${pct(f.levels[f.inner.hi])}`));
        }
        if (S.meanCandles && f.mean) items.push(h('span', {}, h('i', {
            class: 'hollow',
            style: 'border-color: var(--up)'
        }), t('Velas previstas')));
        if (S.paths && f.paths) items.push(h('span', {}, h('i', {
            class: 'line',
            style: 'border-color: var(--accent); opacity: .5; border-top-width: 1px'
        }), t('Trayectorias')));
    }
    for (const p of pinned)items.push(h('span', {}, h('i', {
        class: 'dash',
        style: `border-color: ${p.color}`
    }), `${t('Fijada')} · ${p.forecast.label}`));
    if (!items.length) items.push(h('span', {
        class: 'muted'
    }, t('Sin predicción')));
    el.replaceChildren(...items);
}
function tile(k, v, s) {
    return h('div', {
        class: 'tile'
    }, h('div', {
        class: 'k'
    }, k), h('div', {
        class: 'v'
    }, v), s ? h('div', {
        class: 's'
    }, s) : null);
}
const delta = (pctValue, text = fmtPct(pctValue))=>h('span', {
        class: `delta ${pctValue >= 0 ? 'up' : 'down'}`
    }, icon(pctValue >= 0 ? 'arrowUp' : 'arrowDown', 13), text.replace(/^[+-]/, ''));
const mark = (ok, text)=>ok === null ? h('span', {}, '—') : h('span', {
        class: `mark ${ok ? 'ok' : 'ko'}`
    }, h('span', {
        class: 'dot'
    }, icon(ok ? 'check' : 'x', 12)), text);
const empty = (name, text)=>h('div', {
        class: 'empty'
    }, h('div', {
        class: 'bubble'
    }, icon(name, 22)), h('div', {}, text));
function probText(p, bound) {
    return t(bound === '<' ? 'menos del {p} %' : bound === '>' ? 'más del {p} %' : '{p} %', {
        p: fmtNum(p * 100)
    });
}
function renderSummary() {
    const el = $('tab-summary');
    const f = current;
    if (!f) {
        el.replaceChildren(empty('chart', indexMode() ? mode === 'live' ? 'Forecasting uses the last completed five-minute candle. Open History to review previous calls.' : 'Select Forecast, then Reveal actual to compare the next five minutes. Direction compares the two closing prices.' : t('Pulsa «Predecir» para generar una predicción. La primera vez se descarga el modelo y se guarda en la caché del navegador; después funciona sin volver a descargarlo.')));
        return;
    }
    const s = summarize(f);
    const end = f.times[f.times.length - 1];
    const tiles = [];
    if (s.expectedHigh !== undefined) {
        tiles.push(tile(t('Máximo esperado'), fmtPrice(s.expectedHigh), fmtPct(s.medianRunupPct)), tile(t('Mínimo esperado'), fmtPrice(s.expectedLow), fmtPct(s.medianDrawdownPct)), tile(t('Dispersión final'), `± ${fmtNum(s.endStdPct, 2)} %`, t('entre trayectorias')));
    }
    tiles.push(tile(t('Cálculo'), fmtDuration(f.ms), `${f.label} · ${engine.backend === 'webgpu' ? 'WebGPU' : 'CPU'}`));
    const parts = [
        hero(f, s, end),
        h('div', {
            class: 'tiles compact animate'
        }, ...tiles)
    ];
    const sc = score(f, new Map(all.map((c)=>[
            c.t,
            c
        ])));
    const closedScore = sc && f.times[0] + stepMs <= Date.now() ? sc : null;
    if (closedScore) {
        parts.push(h('div', {
            class: 'section-title'
        }, t('Comparación con lo ocurrido ({a} de {b} velas)', {
            a: closedScore.steps,
            b: f.times.length
        })));
        parts.push(h('div', {
            class: 'tiles animate'
        }, ...scoreTiles(closedScore)));
    }
    const input = h('input', {
        type: 'number',
        class: 'input',
        step: 'any',
        value: S.target > 0 ? String(S.target) : '',
        placeholder: fmtPrice(s.endHi),
        id: 'target'
    });
    const out = h('span', {});
    const update = ()=>{
        const target = Number(input.value);
        S.target = target > 0 ? target : 0;
        saveSettings(S);
        if (!(target > 0)) {
            out.textContent = '';
            return;
        }
        const o = targetOdds(f, target);
        const touch = o.touch !== undefined ? `${t('Lo toca en algún momento: {p} %.', {
            p: fmtNum(o.touch * 100)
        })} ` : '';
        out.textContent = touch + t(o.above ? 'Cierra por encima al final: {p}.' : 'Cierra por debajo al final: {p}.', {
            p: probText(o.endBeyond, o.bound)
        });
    };
    input.addEventListener('input', update);
    parts.push(h('div', {
        class: 'inline-form card'
    }, h('label', {
        for: 'target'
    }, t('Precio objetivo')), input, out));
    update();
    parts.push(h('div', {
        class: 'meta-line'
    }, Object.entries(f.settings).map(([k, v])=>`${t(k)}: ${v}`).join(' · ')));
    el.replaceChildren(...parts);
}
function hero(f, s, end) {
    const up = Math.round(s.pUp * 100);
    const sub = s.pUpBound === '<' ? 'Sube menos del {p} %' : s.pUpBound === '>' ? 'Sube más del {p} %' : 'Sube {p} %';
    const lo = Math.min(s.endLo, s.last);
    const hi = Math.max(s.endHi, s.last);
    const pad = (hi - lo) * 0.08 || hi * 0.001;
    const at = (p)=>`${(p - lo + pad) / (hi - lo + 2 * pad) * 100}%`;
    const fromNow = S.offset === 0 && !csv;
    return h('div', {
        class: 'hero card'
    }, h('div', {
        class: 'hero-main'
    }, h('div', {
        class: 'k'
    }, `${t('Precio previsto')} · ${fmtTime(indexMode() ? end + STEP : end, indexMode() ? 'IST' : S.localTime)}`), h('div', {
        class: 'hero-v'
    }, fmtPrice(s.endMedian)), h('div', {
        class: 's'
    }, delta(s.changePct), h('span', {}, `${t('desde {p}', {
        p: fmtPrice(s.last)
    })} · ${fmtTime(indexMode() ? f.anchor.t + STEP : f.anchor.t, indexMode() ? 'IST' : S.localTime)}`))), h('div', {
        class: 'hero-side'
    }, h('div', {
        class: 'meter'
    }, h('div', {
        class: 'meter-head'
    }, h('span', {}, indexMode() ? 'Next close vs last close' : t('¿Acaba más arriba que al inicio?'))), h('div', {
        class: 'odds'
    }, h('span', {
        class: 'odds-up',
        style: `width:${up}%`
    }), h('span', {
        class: 'odds-down'
    })), h('div', {
        class: 'meter-foot'
    }, h('span', {
        class: 'up'
    }, icon('arrowUp', 13), t(sub, {
        p: up
    })), h('span', {
        class: 'down'
    }, indexMode() ? 'At or below ' + (s.pUpBound === '>' ? '<' : s.pUpBound === '<' ? '>' : '') + (100 - up) + '%' : t('Baja {p} %', {
        p: 100 - up
    }), icon('arrowDown', 13)))), h('div', {
        class: 'meter'
    }, h('div', {
        class: 'meter-head'
    }, h('span', {}, t('Rango {a}–{b} al final', {
        a: pct(s.loLevel),
        b: pct(s.hiLevel)
    })), h('b', {}, `${fmtPct((s.endLo / s.last - 1) * 100, indexMode() ? 2 : 1)} / ${fmtPct((s.endHi / s.last - 1) * 100, indexMode() ? 2 : 1)}`)), h('div', {
        class: 'range'
    }, h('span', {
        class: 'range-band',
        style: `left:${at(s.endLo)};right:calc(100% - ${at(s.endHi)})`
    }), h('span', {
        class: 'range-now',
        style: `left:${at(s.last)}`,
        title: fromNow ? t('Precio actual') : t('Inicio de la predicción')
    }), h('span', {
        class: 'range-mid',
        style: `left:${at(s.endMedian)}`,
        title: t('Mediana')
    })), h('div', {
        class: 'meter-foot'
    }, h('span', {}, fmtPrice(s.endLo)), h('span', {
        class: 'lg now'
    }, lang === 'en' ? fromNow ? 'now' : 'start' : fromNow ? 'ahora' : 'inicio'), h('span', {
        class: 'lg mid'
    }, t('Mediana')), h('span', {}, fmtPrice(s.endHi))))));
}
function scoreTiles(sc) {
    return [
        tile(t('Error medio (MAPE)'), `${fmtNum(sc.mapePct, 2)} %`, `MAE ${fmtPrice(sc.mae)}`),
        tile(t('Habilidad frente a «no se mueve»'), sc.naiveMae ? fmtPct(sc.skill * 100, 0) : '—', !sc.naiveMae ? 'Baseline error is zero' : sc.skill > 0 ? t('mejor que el precio constante') : t('peor que el precio constante')),
        tile(t('Dirección'), mark(sc.directionHit, sc.directionHit ? t('Acertada') : t('Fallada')), t('previsto {a} · real {b}', {
            a: fmtPct(sc.predictedReturnPct),
            b: fmtPct(sc.actualReturnPct)
        })),
        tile(t('Cierres dentro de la banda'), `${fmtNum(sc.coverage * 100)} %`, t('lo esperable es un 80 %'))
    ];
}
function renderBacktest() {
    const el = $('tab-backtest');
    const bt = backtest;
    if (!bt || !bt.rows.length) {
        el.replaceChildren(empty('history', bt?.running ? t('Ejecutando la primera ventana') : t('Aún no hay backtest. Configúralo en el panel «Backtest» y pulsa «Ejecutar backtest».')));
        return;
    }
    const n = bt.rows.length;
    const sum = (fn)=>bt.rows.reduce((a, r)=>a + fn(r.score), 0);
    const judged = bt.rows.filter((r)=>r.score.directionHit !== null);
    const hits = judged.filter((r)=>r.score.directionHit).length;
    const baseline = sum((s)=>s.naiveMae);
    const skill = baseline ? 1 - sum((s)=>s.mae) / baseline : 0;
    const follow = bt.rows.map((r)=>Math.sign(r.score.predictedReturnPct) * r.score.actualReturnPct);
    const compounded = (follow.reduce((a, r)=>a * (1 + r / 100), 1) - 1) * 100;
    const tiles = h('div', {
        class: 'tiles'
    }, tile(t('Ventanas'), bt.running ? `${n} ${lang === 'en' ? 'running' : 'en curso'}` : `${n}`, bt.model), tile(t('Error medio (MAPE)'), `${fmtNum(sum((s)=>s.mapePct) / n, 2)} %`), tile(t('Habilidad frente a «no se mueve»'), baseline ? fmtPct(skill * 100, 0) : '—', !baseline ? 'Baseline error is zero' : skill > 0 ? t('mejor que el precio constante') : t('no mejora al precio constante')), tile(t('Dirección acertada'), judged.length ? t('{a} de {b}', {
        a: hits,
        b: judged.length
    }) : '—', judged.length && indexMode() ? fmtNum(hits * 100 / judged.length, 1) + '% · flat excluded' : judged.length ? t('{p} %; al azar sería el 50 %', {
        p: fmtNum(hits / judged.length * 100)
    }) : undefined), tile(t('Cierres dentro de la banda'), `${fmtNum(sum((s)=>s.coverage) / n * 100)} %`, t('lo esperable es un 80 %')), indexMode() ? tile('Mean absolute error', fmtPrice(sum((s)=>s.mae) / n), 'Last close baseline · ' + fmtPrice(baseline / n) + ' pts') : tile(t('Seguir la señal'), delta(compounded), t('rentabilidad compuesta, sin comisiones')));
    const rows = bt.rows.map((r)=>{
        const s = r.score;
        return h('tr', {
            class: 'clickable',
            title: t('Ver esta ventana en el gráfico'),
            onclick: ()=>showForecast(r.forecast)
        }, h('td', {}, fmtTime(indexMode() ? r.forecast.times[0] : r.forecast.anchor.t, indexMode() ? 'IST' : S.localTime, true)), h('td', {}, fmtPct(s.predictedReturnPct)), h('td', {}, fmtPct(s.actualReturnPct)), h('td', {}, mark(s.directionHit, s.directionHit ? t('Sí') : t('No'))), h('td', {}, `${fmtNum(s.mapePct, 2)} %`), h('td', {}, s.naiveMae ? fmtPct(s.skill * 100, 0) : '—'), h('td', {}, `${fmtNum(s.coverage * 100)} %`));
    });
    const head = [
        indexMode() ? 'Target IST' : t('Inicio'),
        t('Previsto'),
        t('Real'),
        t('Dirección'),
        'MAPE',
        t('Habilidad'),
        t('En banda')
    ].map((x)=>h('th', {}, x));
    el.replaceChildren(tiles, ...indexMode() ? [
        backtestView(bt.rows.flatMap(({ forecast: f })=>{
            const summary = summarize(f);
            const actual = all.find((b)=>b.t === f.times[0]);
            return actual ? [
                {
                    prior: f.anchor.c,
                    target: actual.t,
                    actual: actual.c,
                    pred: summary.endMedian,
                    lo: summary.endLo,
                    hi: summary.endHi
                }
            ] : [];
        }))
    ] : [], h('div', {
        class: 'section-title'
    }, t('Por ventana (pulsa una fila para verla en el gráfico)')), h('div', {
        class: 'scroll-card card'
    }, h('div', {
        class: 'table-wrap'
    }, h('table', {}, h('thead', {}, h('tr', {}, ...head)), h('tbody', {}, ...rows)))), h('div', {
        class: 'hint',
        style: 'margin-top:8px'
    }, t('Pocas ventanas dicen poco: con menos de 30 las diferencias suelen ser ruido. «Previsto» y «Real» son la variación entre el último cierre del contexto y el final del horizonte.')));
}
function showForecast(f) {
    if (indexMode()) {
        $('sc-past').hidden = false;
        chart.live(undefined, '', '', false, nifty.records);
    }
    current = f;
    chart.setForecast(current, pinned);
    chart.focus();
    renderAll();
    $('chart').scrollIntoView({
        behavior: 'smooth',
        block: 'center'
    });
}
function tableRows(f) {
    const actual = new Map(all.map((c)=>[
            c.t,
            c
        ]));
    const head = [
        'time',
        ...f.levels.map(pct),
        ...f.mean ? [
            'mean_open',
            'mean_high',
            'mean_low',
            'mean_close',
            'mean_volume'
        ] : [],
        'actual_close'
    ];
    const rows = f.times.map((t, i)=>[
            new Date(t).toISOString(),
            ...f.q.map((q)=>q[i]),
            ...f.mean ? [
                f.mean[i].o,
                f.mean[i].h,
                f.mean[i].l,
                f.mean[i].c,
                f.mean[i].v
            ] : [],
            actual.get(t)?.c ?? ''
        ]);
    return {
        head,
        rows
    };
}
function renderTable() {
    const el = $('tab-table');
    const f = current;
    if (!f) {
        el.replaceChildren(empty('chart', t('Sin predicción todavía.')));
        return;
    }
    const actual = new Map(all.map((c)=>[
            c.t,
            c
        ]));
    const head = [
        t('Vela'),
        pct(f.levels[f.outer.lo]),
        t('Mediana'),
        pct(f.levels[f.outer.hi]),
        t('Variación'),
        ...f.mean ? [
            t('Volumen medio')
        ] : [],
        t('Real')
    ];
    const body = f.times.map((t, i)=>{
        const med = f.q[f.median][i];
        const real = actual.get(t);
        return h('tr', {}, h('td', {}, fmtTime(t, indexMode() ? 'IST' : S.localTime)), h('td', {}, fmtPrice(f.q[f.outer.lo][i])), h('td', {}, fmtPrice(med)), h('td', {}, fmtPrice(f.q[f.outer.hi][i])), h('td', {}, fmtPct((med / f.anchor.c - 1) * 100)), f.mean ? h('td', {}, fmtCompact(f.mean[i].v)) : null, h('td', {}, real ? fmtPrice(real.c) : '—'));
    });
    el.replaceChildren(h('div', {
        class: 'scroll-card card'
    }, h('div', {
        class: 'table-wrap'
    }, h('table', {}, h('thead', {}, h('tr', {}, ...head.map((x)=>h('th', {}, x)))), h('tbody', {}, ...body)))));
}
async function renderModels() {
    if (!manifest) return;
    const el = $('tab-models');
    const ids = [
        'kronos:base'
    ];
    const rows = await Promise.all(ids.map(async (id)=>{
        const info = modelInfo();
        const cached = (await Promise.all(info.files.map(isCached))).every(Boolean);
        const size = info.files.reduce((a, f)=>a + f.bytes, 0);
        const state = inMemory.has(id) ? 'mem' : cached ? 'cached' : 'none';
        const status = h('span', {
            class: `pill ${state}`
        }, state === 'mem' ? t('En memoria') : state === 'cached' ? t('Descargado') : t('Sin descargar'));
        const get = h('button', {
            class: 'btn small',
            hidden: cached
        }, icon('download', 14), t('Descargar'));
        get.addEventListener('click', async ()=>{
            get.disabled = true;
            try {
                let before = 0;
                for (const f of info.files){
                    await fetchModel(f, (loaded)=>status.textContent = t('Descargando {a} de {b}', {
                            a: fmtBytes(before + loaded),
                            b: fmtBytes(size)
                        }));
                    before += f.bytes;
                }
            } catch (e) {
                notice(e.message);
            }
            void renderModels();
        });
        const del = h('button', {
            class: 'btn small ghost icon-sm',
            hidden: !cached,
            title: t('Borrar de la caché'),
            'aria-label': t('Borrar')
        }, icon('trash', 14));
        del.addEventListener('click', async ()=>{
            await removeCached(info.files);
            void renderModels();
        });
        return h('div', {
            class: `model-row card${S.model === id ? ' current' : ''}`
        }, h('div', {
            class: 'avatar'
        }, icon('cpu', 18)), h('div', {
            class: 'model-info'
        }, h('div', {
            class: 'name'
        }, info.label), h('div', {
            class: 'meta'
        }, t('{p} parámetros · {s} · contexto {n}', {
            p: info.params,
            s: fmtBytes(size),
            n: info.maxContext
        })), status), h('div', {
            class: 'btns'
        }, get, del));
    }));
    let usage = '';
    try {
        const est = await navigator.storage?.estimate();
        if (est?.usage !== undefined && est.quota) usage = t('Almacenamiento del sitio: {a} usados de {b} disponibles.', {
            a: fmtBytes(est.usage),
            b: fmtBytes(est.quota)
        });
    } catch  {}
    el.replaceChildren(h('div', {
        class: 'models'
    }, ...rows), h('div', {
        class: 'hint',
        style: 'margin-top:8px'
    }, `${usage} ${t('Los modelos se guardan en este navegador y no se vuelven a descargar.')}`));
}
function updateTabFade() {
    const bar = document.querySelector('.tabs');
    bar.classList.toggle('fade-l', bar.scrollLeft > 4);
    bar.classList.toggle('fade-r', bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 4);
}
function selectTab(name) {
    for (const b of document.querySelectorAll('.tabs button')){
        const on = b.dataset.tab === name;
        b.setAttribute('aria-selected', String(on));
        if (on) {
            const ind = $('tab-ind');
            ind.style.width = `${b.offsetWidth}px`;
            ind.style.transform = `translateX(${b.offsetLeft}px)`;
            const bar = b.parentElement;
            if (b.offsetLeft < bar.scrollLeft || b.offsetLeft + b.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollTo({
                left: b.offsetLeft - 24,
                behavior: 'smooth'
            });
        }
    }
    for (const t of document.querySelectorAll('.tab'))t.hidden = t.id !== `tab-${name}`;
}
function exportAs(kind) {
    const f = current;
    if (!f) return;
    const stamp = new Date(f.anchor.t).toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const name = `${csv ? 'csv' : S.symbol}-${filename}-${stamp}`;
    if (kind === 'png') {
        chart.screenshot().toBlob((b)=>b && download(`${name}.png`, b));
        return;
    }
    const { head, rows } = tableRows(f);
    if (kind === 'csv') {
        download(`${name}.csv`, [
            head.join(','),
            ...rows.map((r)=>r.join(','))
        ].join('\n'), 'text/csv');
        return;
    }
    const payload = {
        model: brand.model,
        source: brand.engine,
        pair: pairLabel(),
        anchor: {
            time: new Date(f.anchor.t).toISOString(),
            close: f.anchor.c
        },
        settings: f.settings,
        columns: head,
        rows,
        paths: f.paths?.map((p)=>Array.from({
                length: f.times.length
            }, (_, i)=>p[i * 6 + 3]))
    };
    download(`${name}.json`, JSON.stringify(payload, null, 1), 'application/json');
}
function applyTheme() {
    if (S.theme === 'dark' || S.theme === 'light') document.documentElement.dataset.theme = S.theme;
    else delete document.documentElement.dataset.theme;
    const dark = S.theme === 'dark' || S.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches;
    $('btn-theme').replaceChildren(icon(dark ? 'sun' : 'moon', 18));
    chart?.setColors(chartColors());
}
function wireActions() {
    const market = (id)=>{
        if (S.source === id && id === 'nifty') return;
        const field = inputs.get('source');
        field.value = id;
        field.dispatchEvent(new Event('change'));
    };
    $('sc-bitcoin').onclick = ()=>market('binance');
    $('sc-index').onclick = ()=>market('nifty');
    $('sc-return').onclick = ()=>{
        chart.setCandles(all);
        current = lastNifty;
        $('sc-past').hidden = true;
        chart.setForecast(current, pinned);
        chart.focus();
        renderAll();
    };
    $('btn-predict').addEventListener('click', ()=>void predict());
    $('btn-cancel').addEventListener('click', ()=>engine.cancel());
    $('btn-pin').addEventListener('click', ()=>{
        if (!current || pinned.length >= 2) return;
        const used = new Set(pinned.map((p)=>p.color));
        const color = [
            cssVar('--pin-1'),
            cssVar('--pin-2')
        ].find((c)=>!used.has(c));
        pinned = [
            ...pinned,
            {
                forecast: current,
                color
            }
        ];
        current = null;
        chart.setForecast(null, pinned);
        renderAll();
        toast(t('Predicción fijada. Lanza otra para compararlas.'));
    });
    $('btn-clear').addEventListener('click', ()=>{
        if (indexMode()) {
            $('sc-return').click();
            return;
        }
        current = null;
        pinned = [];
        $('sc-past').hidden = true;
        chart.setForecast(null, pinned);
        renderAll();
    });
    const menu = $('export-menu');
    const exportBtn = $('btn-export');
    const toggleMenu = (open)=>{
        menu.classList.toggle('open', open);
        exportBtn.setAttribute('aria-expanded', String(open));
    };
    exportBtn.addEventListener('click', (e)=>{
        e.stopPropagation();
        toggleMenu(!menu.classList.contains('open'));
    });
    document.addEventListener('click', ()=>toggleMenu(false));
    const engineBox = $('engine');
    const enginePop = $('engine-pop');
    const engineOpen = (open)=>{
        enginePop.classList.toggle('open', open);
        $('engine-btn').setAttribute('aria-expanded', String(open));
    };
    let hoverTimer = 0;
    engineBox.addEventListener('pointerenter', (e)=>{
        if (e.pointerType !== 'mouse') return;
        clearTimeout(hoverTimer);
        engineOpen(true);
    });
    engineBox.addEventListener('pointerleave', (e)=>{
        if (e.pointerType !== 'mouse') return;
        hoverTimer = window.setTimeout(()=>engineOpen(false), 180);
    });
    $('engine-btn').addEventListener('click', (e)=>{
        e.stopPropagation();
        engineOpen(!enginePop.classList.contains('open'));
    });
    enginePop.addEventListener('click', (e)=>e.stopPropagation());
    document.addEventListener('click', ()=>engineOpen(false));
    const drawer = (open)=>document.body.classList.toggle('drawer-open', open);
    $('btn-settings').addEventListener('click', ()=>drawer(true));
    $('btn-close-settings').addEventListener('click', ()=>drawer(false));
    $('backdrop').addEventListener('click', ()=>drawer(false));
    addEventListener('resize', ()=>selectTab(document.querySelector('.tabs [aria-selected="true"]')?.dataset.tab ?? 'summary'));
    menu.addEventListener('click', (e)=>{
        const kind = e.target.closest('[data-export]')?.dataset.export;
        if (kind) exportAs(kind);
    });
    $('btn-share').addEventListener('click', async ()=>{
        const url = shareUrl(S);
        try {
            await navigator.clipboard.writeText(url);
            toast(t('Enlace copiado'));
        } catch  {
            prompt(t('Copia este enlace'), url);
        }
    });
    $('btn-theme').addEventListener('click', ()=>{
        const dark = S.theme === 'dark' || S.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches;
        S.theme = dark ? 'light' : 'dark';
        saveSettings(S);
        applyTheme();
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
    for (const b of document.querySelectorAll('.tabs button'))b.addEventListener('click', ()=>selectTab(b.dataset.tab));
    document.querySelector('.tabs').addEventListener('scroll', updateTabFade, {
        passive: true
    });
    addEventListener('resize', updateTabFade);
    document.addEventListener('keydown', (e)=>{
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void predict();
        if (e.key === 'Escape') {
            engineOpen(false);
            if (document.body.classList.contains('drawer-open')) drawer(false);
            else if (busy) engine.cancel();
        }
    });
}
async function main() {
    hydrateIcons();
    buildControls();
    chart = new ForecastChart($('chart'), chartColors(), viewOptions());
    applyTheme();
    wireActions();
    document.addEventListener('visibilitychange', ()=>{
        if (!document.hidden) nifty.resume();
    });
    document.title = brand.app + ' | ' + brand.title;
    $('sc-history-tab').title = brand.history;
    document.querySelector('[data-tab=backtest]').title = brand.backtest;
    $('engine-btn').title = brand.engine;
    $('engine-btn').setAttribute('aria-label', brand.engine);
    $('sc-panel').setAttribute('aria-label', brand.data);
    renderAll();
    selectTab('summary');
    updateTabFade();
    void document.fonts?.ready.then(()=>{
        selectTab('summary');
        updateTabFade();
    });
    log(t('WebGPU · aislamiento de origen: {i} · núcleos: {n}', {
        i: crossOriginIsolated ? t('sí') : t('no'),
        n: navigator.hardwareConcurrency ?? '?'
    }));
    booting = true;
    let starting = true;
    await connection(async (connected)=>{
        if (connected || indexMode()) {
            S.source = 'nifty';
            mode = connected ? 'live' : 'demo';
            rememberMode();
            switchProfile();
            if (!starting) {
                setSelect('source', 'nifty');
                if (connected) {
                    S.live = true;
                    S.autoPredict = true;
                }
                await loadData();
            }
        }
    });
    starting = false;
    if (mode !== 'demo' && !document.body.hasAttribute('data-broker')) mode = 'demo';
    const data = loadData();
    try {
        manifest = await loadManifest();
        saveSettings(S);
        void navigator.storage?.persist?.().catch(()=>{});
        log(t('Catálogo: {n} archivos de modelo', {
            n: allFiles(manifest).length
        }));
        log('Initializing ' + brand.engine);
        await startEngine();
        log(brand.model + ' is ready');
    } catch (e) {
        notice(e.message);
    }
    await data;
    syncButtons();
    flushAuto();
}
void main();
