import { brand } from '../brand.js';
import { t } from '../i18n.js';
const LOCAL_BASE = '/models/';
const MODEL_BASES = [
    ...new Set([
        LOCAL_BASE,
        "https://kronos-models.aminox.dev/",
        'https://kronos-models.aminox.dev/',
        'https://kronos.aminox.dev/models/'
    ].filter((b)=>!!b))
];
const CACHE = 'kronos-models-v1';
const query = (f)=>`${f.file}?v=${f.sha256.slice(0, 12)}`;
export const modelUrl = (f)=>`${LOCAL_BASE}${query(f)}`;
let manifest = null;
export function loadManifest() {
    manifest ??= fetch(`${LOCAL_BASE}manifest.json`, {
        cache: 'no-cache'
    }).then((r)=>{
        if (!r.ok) throw new Error(t('No se pudo leer el catálogo de modelos ({s})', {
            s: r.status
        }));
        return r.json().then((m)=>({
                models: {
                    base: m.models.base
                },
                tokenizers: {
                    tokbase: m.tokenizers.tokbase
                },
                chronos: {}
            }));
    });
    return manifest;
}
async function download(f, onBytes) {
    for (const base of MODEL_BASES){
        try {
            const res = await fetch(base + query(f), {
                mode: 'cors'
            });
            if (!res.ok || !res.body) throw new Error(t('No se pudo descargar {f} ({s})', {
                f: f.file,
                s: res.status
            }));
            const buf = new Uint8Array(f.bytes);
            const reader = res.body.getReader();
            let loaded = 0;
            for(;;){
                const { done, value } = await reader.read();
                if (done) break;
                if (loaded + value.byteLength > f.bytes) throw new Error(`${f.file}: ${t('tamaño inesperado')}`);
                buf.set(value, loaded);
                loaded += value.byteLength;
                onBytes(loaded, false);
            }
            if (loaded !== f.bytes) throw new Error(`${f.file}: ${t('descarga incompleta ({a}/{b} bytes)', {
                a: loaded,
                b: f.bytes
            })}`);
            const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
            if (Array.from(hash, (x)=>x.toString(16).padStart(2, '0')).join('') !== f.sha256) throw Error('Incorrect model checksum');
            return buf;
        } catch (e) {}
    }
    throw Error('Prediction resource download failed. Check connectivity and available storage.');
}
async function openCache() {
    try {
        return await caches.open(CACHE);
    } catch  {
        return null;
    }
}
export async function isCached(f) {
    const cache = await openCache();
    return !!cache && !!await cache.match(modelUrl(f));
}
export async function removeCached(files) {
    const cache = await openCache();
    if (cache) await Promise.all(files.map((f)=>cache.delete(modelUrl(f))));
}
export async function pruneCache(m) {
    const cache = await openCache();
    if (!cache) return;
    const keep = new Set(allFiles(m).map((f)=>new URL(modelUrl(f), location.origin).href));
    for (const req of (await cache.keys()))if (!keep.has(req.url)) await cache.delete(req);
}
export function allFiles(m) {
    return [
        ...Object.values(m.tokenizers).flatMap((t)=>[
                t.enc,
                t.dec
            ]),
        ...Object.values(m.models).flatMap((k)=>[
                k.lm,
                k.s2
            ]),
        ...Object.values(m.chronos).map((c)=>c.model)
    ];
}
export async function fetchModel(f, onBytes) {
    if (![
        'base_lm.onnx',
        'base_s2.onnx',
        'tokbase_enc.onnx',
        'tokbase_dec.onnx'
    ].includes(f.file)) throw Error('Only ' + brand.model + ' files are supported.');
    const url = modelUrl(f);
    const cache = await openCache();
    const hit = await cache?.match(url);
    if (hit) {
        const buf = new Uint8Array(await hit.arrayBuffer());
        if (buf.byteLength === f.bytes) {
            onBytes(f.bytes, true);
            return buf;
        }
        await cache.delete(url);
    }
    const buf = await download(f, onBytes);
    try {
        await cache?.put(url, new Response(buf, {
            headers: {
                'content-type': 'application/octet-stream',
                'content-length': String(f.bytes)
            }
        }));
    } catch  {}
    return buf;
}
