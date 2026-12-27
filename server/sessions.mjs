import { createHash,randomBytes, timingSafeEqual } from 'node:crypto';
import { credential, remember } from './credentials.mjs';
import { ticker } from './ticks.mjs';
import { makeMarket } from './market.mjs';

export function sessions(mode, base, password, path = new URL('../.env', import.meta.url), web = fetch) {
  const hosted = mode === 'hosted';
  const cookie = hosted ? '__Host-sirius' : 'sirius';
  const records = new Map();
  const limit=hosted?32:1;
  let attempts = 0, reset = 0, localBusy = false;
  let initial = mode === 'private' ? process.env.UPSTOX_ACCESS_TOKEN?.trim() : '';
  function revoke(id) {
    const session = records.get(id);
    records.delete(id);
    session?.stream.close();
  }
  setInterval(() => {
    for (const [id,s] of records) if (s.until <= Date.now()) revoke(id);
  }, 10000).unref();
  return async function access(req,res,p,json) {
    const id = req.headers.cookie?.split(/; */).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
    if (records.get(id)?.until <= Date.now()) revoke(id);
    const current = records.get(id);
    if (req.url.includes('?') && p === '/api/session') return json(400,{error:'Invalid request.'});
    if (current?.market.status().auth==='Auth failed' && p!=='/api/session') {
      revoke(id);
      if (p==='/api/status') return json(200,{mode,auth:'Auth failed',state:'Auth failed'});
      return json(401,{error:'Session expired. Connect again.'});
    }
    if (p === '/api/status') {
      json(200, {mode, ...(current?.stream.status() ?? {auth:'Missing token',state:'Missing token'})});
      return;
    }
    if (p !== '/api/session') {
      if (!current) json(401,{error:'Connect Upstox to access market data.'});
      return current;
    }
    if (mode === 'practice' || req.method !== 'POST' || req.headers.origin !== base ||
        req.headers['content-type'] !== 'application/json' || req.headers['x-sirius'] !== '1' ||
        !/^\d+$/.test(req.headers['content-length'] ?? '') || Number(req.headers['content-length']) > 18000)
      return json(403,{error:'Request refused.'});
    if (Date.now() >= reset) { attempts = 0; reset = Date.now()+60000; }
    if (!current && ++attempts > 12) return json(429,{error:'Rate limited. Retry in one minute.'});
    let raw = '';
    for await (const part of req) raw += part;
    let body;
    try { body=JSON.parse(raw); } catch { return json(400,{error:'Invalid request.'}); }
    if (!body || typeof body !== 'object') return json(400,{error:'Invalid request.'});
    const {action,token,login,save} = body;
    if (typeof save !== 'boolean' || (hosted && save)) return json(400,{error:'Invalid persistence option.'});
    const setCookie = value => res.setHeader('Set-Cookie',cookie+'='+value+'; Path=/; HttpOnly; SameSite=Strict'+
      (hosted ? '; Secure' : '')+'; Max-Age='+(value ? 28800 : 0));
    if (!hosted && localBusy) return json(409,{error:'Connection in progress. Retry shortly.'});
    localBusy = !hosted;
    try {
      if (action === 'logout' || action === 'clear') {
        if (action === 'clear' && !hosted) { await remember(path,''); initial=''; }
        revoke(id);
        setCookie('');
        return json(200,{connected:false});
      }
      if (hosted && (!current || current.market.status().auth==='Auth failed')) {
        const digest = value => createHash('sha256').update(value).digest();
        if (typeof login !== 'string' || !timingSafeEqual(digest(login),digest(password))) return json(401,{error:'Private login failed.'});
      }
      const candidate = action === 'saved' && !hosted ? await credential(true,path,{UPSTOX_ACCESS_TOKEN:initial}) : token;
      if (action === 'saved' && hosted) return json(400,{error:'Private session required.'});
      if (action === 'saved' && !candidate) return json(200,{connected:false});
      if (typeof candidate !== 'string' || !/^[A-Za-z0-9._~-]{12,16384}$/.test(candidate) ||
          !['saved','connect'].includes(action) || typeof save !== 'boolean' || (hosted && save))
        return json(400,{error:'Enter the raw Analytics Token.'});
      if (hosted && !current && records.size>=limit) return json(429,{error:'Private session limit reached.'});
      const market = makeMarket(candidate,{web});
      try {
        const quote = await market.validate();
        if (!Object.values(quote).some(q => Number.isFinite(q?.last_price))) throw Error();
      } catch (err) {
        if (market.status().auth === 'Auth failed') return json(401,{error:'Authentication failed. Check or renew your token.'});
        if (/429/.test(err.message)) return json(429,{error:'Upstox rate limit. Retry in one minute.'});
        return json(503,{error:'Market connection unavailable. Retry shortly.'});
      }
      if (current && records.get(id)!==current) return json(401,{error:'Session ended. Log in again.'});
      if (save) { await remember(path,candidate); initial=''; }
      if (!hosted) for (const old of records.keys()) revoke(old);
      revoke(id);
      const key = randomBytes(32).toString('hex');
      records.set(key,{market,stream:ticker(market),until:Date.now()+28800000});
      setCookie(key);
      json(200,{connected:true});
    } catch { json(500,{error:'Unable to update connection. Check local file permissions.'}); }
    finally { localBusy=false; }
  };
}
