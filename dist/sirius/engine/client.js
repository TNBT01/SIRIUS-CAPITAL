import { lang, t } from '../i18n.js';
export class CancelError extends Error {
}
export class Engine {
    worker = null;
    pending = new Map();
    nextId = 1;
    ready = null;
    backend = 'wasm';
    threads = 1;
    start(backend, threads) {
        this.stop();
        this.backend = backend;
        const worker = new Worker(new URL('./worker.js', import.meta.url), {
            type: 'module'
        });
        this.worker = worker;
        this.ready = new Promise((resolve, reject)=>{
            worker.onerror = (e)=>{
                reject(new Error(e.message || t('No se pudo iniciar el motor de inferencia')));
                this.failAll(new Error(e.message || t('El motor de inferencia se detuvo')));
            };
            worker.onmessage = (ev)=>{
                const m = ev.data;
                if (m.type === 'ready') {
                    this.threads = m.threads;
                    resolve({
                        backend: m.backend,
                        threads: m.threads
                    });
                    return;
                }
                const p = this.pending.get(m.id);
                if (!p) return;
                if (m.type === 'progress') p.events?.progress?.(m.stage, m.done, m.total);
                else if (m.type === 'download') p.events?.download?.(m.file, m.loaded, m.total, m.cached);
                else {
                    this.pending.delete(m.id);
                    if (m.type === 'done') p.resolve({
                        result: m.result,
                        ms: m.ms
                    });
                    else p.reject(m.cancelled ? new CancelError(m.message) : new Error(m.message));
                }
            };
        });
        this.send({
            type: 'init',
            backend,
            threads,
            lang
        });
        return this.ready;
    }
    stop() {
        this.worker?.terminate();
        this.worker = null;
        this.failAll(new CancelError(t('Motor reiniciado')));
    }
    failAll(e) {
        for (const p of this.pending.values())p.reject(e);
        this.pending.clear();
    }
    send(m) {
        this.worker?.postMessage(m);
    }
    async call(msg, events) {
        if (!this.ready) throw new Error(t('Motor no iniciado'));
        await this.ready;
        const id = this.nextId++;
        return new Promise((resolve, reject)=>{
            this.pending.set(id, {
                resolve: resolve,
                reject,
                events
            });
            this.send({
                ...msg,
                id
            });
        });
    }
    load(family, key, events) {
        return this.call({
            type: 'load',
            family,
            key
        }, events);
    }
    kronos(key, candles, futureTimes, params, events) {
        return this.call({
            type: 'kronos',
            key,
            candles,
            futureTimes,
            params
        }, events);
    }
    release() {
        return this.call({
            type: 'release'
        });
    }
    cancel() {
        this.send({
            type: 'cancel'
        });
    }
}
