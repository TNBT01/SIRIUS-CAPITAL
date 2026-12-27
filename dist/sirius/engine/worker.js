import { brand } from '../brand.js';
import { setLang, t } from '../i18n.js';
import { runKronos } from './kronos.js';
import { fetchModel, loadManifest } from './store.js';
import { CancelledError } from './types.js';
const ctx = self;
const post = (m, transfer = [])=>ctx.postMessage(m, transfer);
let ort;
let backend = 'wasm';
let cancelled = false;
let queue = Promise.resolve();
const kronos = new Map();
const tokenizers = new Map();
async function init(want, threads) {
    backend = want;
    ort = want === 'webgpu' ? await import("/assets/ort.webgpu.bundle.min-C9hCahhR.js") : await import("/assets/ort.wasm.bundle.min-5x9m4AY4.js");
    ort.env.wasm.wasmPaths = new URL('/ort/', ctx.location.origin).href;
    ort.env.wasm.numThreads = ctx.crossOriginIsolated ? threads : 1;
    ort.env.logLevel = 'error';
    post({
        type: 'ready',
        backend,
        threads: ort.env.wasm.numThreads
    });
}
async function session(id, f, gpuOutputs = []) {
    const bytes = await fetchModel(f, (loaded, cached)=>post({
            type: 'download',
            id,
            file: f.file,
            loaded,
            total: f.bytes,
            cached
        }));
    const opts = {
        executionProviders: [
            backend
        ],
        graphOptimizationLevel: 'all',
        logSeverityLevel: 3
    };
    if (backend === 'webgpu' && gpuOutputs.length) {
        opts.preferredOutputLocation = Object.fromEntries(gpuOutputs.map((n)=>[
                n,
                'gpu-buffer'
            ]));
    }
    post({
        type: 'progress',
        id,
        stage: 'compile',
        done: 0,
        total: 1
    });
    return await ort.InferenceSession.create(bytes, opts);
}
function cacheOutputs(meta) {
    const names = [
        'h_last',
        'nck',
        'ncv'
    ];
    for(let l = 0; l < meta.n_layers; l++)names.push(`nk${l}`, `nv${l}`);
    return names;
}
async function load(id, family, key) {
    if (family !== 'kronos' || key !== 'base') throw Error('Only ' + brand.model + ' is supported.');
    const manifest = await loadManifest();
    if (kronos.has(key)) return;
    const meta = manifest.models[key];
    if (!meta) throw new Error(t('Modelo desconocido: {k}', {
        k: key
    }));
    let tok = tokenizers.get(meta.tokenizer);
    if (!tok) {
        const t = manifest.tokenizers[meta.tokenizer];
        tok = {
            enc: await session(id, t.enc),
            dec: await session(id, t.dec)
        };
        tokenizers.set(meta.tokenizer, tok);
    }
    kronos.set(key, {
        ...tok,
        lm: await session(id, meta.lm, cacheOutputs(meta)),
        s2: await session(id, meta.s2)
    });
}
async function handle(m) {
    if (m.type === 'init' || m.type === 'cancel') return;
    const started = performance.now();
    try {
        let result;
        const transfer = [];
        const progress = (stage, done, total)=>post({
                type: 'progress',
                id: m.id,
                stage,
                done,
                total
            });
        if (m.type === 'load') {
            await load(m.id, m.family, m.key);
        } else if (m.type === 'release') {
            const all = [
                ...kronos.values()
            ].flatMap((k)=>[
                    k.lm,
                    k.s2
                ]);
            all.push(...[
                ...tokenizers.values()
            ].flatMap((t)=>[
                    t.enc,
                    t.dec
                ]));
            kronos.clear();
            tokenizers.clear();
            await Promise.all(all.map((s)=>s.release()));
        } else if (m.type === 'kronos') {
            await load(m.id, 'kronos', m.key);
            const meta = (await loadManifest()).models[m.key];
            cancelled = false;
            const res = await runKronos(ort, kronos.get(m.key), meta, m.candles, m.futureTimes, m.params, progress, ()=>cancelled);
            result = res;
            transfer.push(...res.paths.map((p)=>p.buffer));
        } else {
            throw Error('Only ' + brand.model + ' is supported.');
        }
        post({
            type: 'done',
            id: m.id,
            result,
            ms: performance.now() - started
        }, transfer);
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        post({
            type: 'error',
            id: m.id,
            message,
            cancelled: e instanceof CancelledError
        });
    }
}
ctx.onmessage = (ev)=>{
    const m = ev.data;
    if (m.type === 'cancel') {
        cancelled = true;
        return;
    }
    if (m.type === 'init') setLang(m.lang);
    queue = queue.then(()=>m.type === 'init' ? init(m.backend, m.threads) : handle(m));
};
