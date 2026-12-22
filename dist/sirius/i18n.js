import { EN } from './i18n.en.js';
function detect() {
    if (typeof document !== 'undefined') return document.documentElement.lang.startsWith('en') ? 'en' : 'es';
    return 'es';
}
export let lang = detect();
export let locale = lang === 'en' ? 'en-US' : 'es-ES';
export function setLang(l) {
    lang = l;
    locale = l === 'en' ? 'en-US' : 'es-ES';
}
export function t(es, vars) {
    let s = lang === 'en' ? EN[es] ?? es : es;
    if (vars) s = s.replace(/\{(\w+)\}/g, (_, k)=>String(vars[k] ?? ''));
    return s;
}
export const localPath = (p)=>lang === 'en' ? `/en${p}` : p;
