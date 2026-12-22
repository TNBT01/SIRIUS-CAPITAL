export const DEFAULTS = {
    source: 'binance',
    symbol: 'BTCUSDT',
    interval: '1h',
    lookback: 400,
    includeOpen: false,
    live: true,
    model: 'kronos:base',
    backend: 'auto',
    threads: 0,
    horizon: 48,
    samples: 16,
    batch: 8,
    temperature: 1,
    topP: 0.9,
    topK: 0,
    seed: 42,
    randomSeed: true,
    fastWindow: false,
    offset: 0,
    autoPredict: false,
    bands: true,
    paths: true,
    meanCandles: true,
    median: true,
    volume: true,
    log: false,
    localTime: true,
    theme: 'auto',
    btWindows: 8,
    btStride: 0,
    btSamples: 8,
    target: 0
};
const KEY = 'sirius-base-settings-1';
const SHARED = [
    'source',
    'symbol',
    'interval',
    'lookback',
    'includeOpen',
    'model',
    'horizon',
    'samples',
    'temperature',
    'topP',
    'topK',
    'seed',
    'randomSeed',
    'fastWindow',
    'offset'
];
function coerce(key, raw) {
    const def = DEFAULTS[key];
    if (typeof def === 'number') {
        const n = Number(raw);
        return Number.isFinite(n) ? n : undefined;
    }
    if (typeof def === 'boolean') return raw === true || raw === 'true' || raw === '1';
    return typeof raw === 'string' ? raw : undefined;
}
export function loadSettings() {
    const s = {
        ...DEFAULTS
    };
    const apply = (obj, keys)=>{
        for (const k of keys){
            if (!(k in obj)) continue;
            const v = coerce(k, obj[k]);
            if (v !== undefined) s[k] = v;
        }
    };
    try {
        apply(JSON.parse(localStorage.getItem(KEY) ?? '{}'), Object.keys(DEFAULTS));
    } catch  {}
    if (location.hash.length > 1) {
        apply(Object.fromEntries(new URLSearchParams(location.hash.slice(1))), SHARED);
        history.replaceState(null, '', location.pathname + location.search);
    }
    if (s.source === 'csv') s.source = DEFAULTS.source;
    s.model = 'kronos:base';
    return s;
}
export function saveSettings(s) {
    try {
        localStorage.setItem(KEY, JSON.stringify({
            ...s,
            model: 'kronos:base'
        }));
    } catch  {}
}
export function shareUrl(s) {
    const p = new URLSearchParams();
    for (const k of SHARED)if (k !== 'model' && s[k] !== DEFAULTS[k]) p.set(k, String(s[k]));
    const hash = p.toString();
    return `${location.origin}${location.pathname}${hash ? `#${hash}` : ''}`;
}
