import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sessions } from '../server/sessions.mjs';
import { remember } from '../server/credentials.mjs';

const origin='https://private.example.test';
const login=randomUUID();
const mock = (status=200) => async (url,opts) => {
  assert.ok(url.startsWith('https://api.upstox.com/v3/market-quote/ltp?'));
  assert.ok(!url.includes(opts.headers.Authorization.slice(7)));
  return new Response(JSON.stringify({status:'success',data:{index:{last_price:200}}}),{status});
};
async function call(access,body,cookie='',source=origin,route='/api/session') {
  const raw=JSON.stringify({action:'connect',save:false,login,...body});
  const req=Readable.from([Buffer.from(raw)]);
  req.method=route==='/api/session'?'POST':'GET';
  req.url=route;
  req.headers={origin:source,cookie,'content-length':String(Buffer.byteLength(raw)),'content-type':'application/json','x-sirius':'1'};
  let code,reply,header='';
  const session=await access(req,{setHeader:(_,value)=>{header=value;}},route,(status,result)=>{code=status;reply=result;});
  if (body.token) assert.ok(!JSON.stringify([header,reply]).includes(body.token));
  return {code,reply,header,cookie:header.split(';')[0],session};
}
test('Hosted sessions enforce login, validate market access, isolate streams and expire',async()=>{
  const access=sessions('hosted',origin,login,undefined,mock());
  const token=randomUUID();
  assert.equal((await call(access,{token,login:'invalid'})).code,401);
  assert.equal((await call(access,{token},'','https://other.example')).code,403);
  assert.equal((await call(access,{token,save:true})).code,400);
  assert.equal((await call(access,{token:'Bearer '+token})).code,400);
  const a=await call(access,{token}), b=await call(access,{token:randomUUID()});
  assert.equal(a.code,200);
  assert.match(a.header,/HttpOnly; SameSite=Strict; Secure/);
  assert.notEqual(a.cookie,b.cookie);
  const market=c=>call(access,{},c,origin,'/api/ticks');
  assert.equal((await market('')).code,401);
  assert.notEqual((await market(a.cookie)).session.stream,(await market(b.cookie)).session.stream);
  await call(access,{action:'logout'},a.cookie);
  assert.equal((await market(a.cookie)).code,401);
  const second=(await market(b.cookie)).session;
  second.until=0;
  assert.equal((await market(b.cookie)).code,401);
});
test('Denied and rate-limited broker requests issue no session',async()=>{
  for(const code of [401,403,429,503]){
    const access=sessions('hosted',origin,login,undefined,mock(code));
    const result=await call(access,{token:randomUUID()});
    assert.equal(result.code,code===403?401:code);
    assert.equal(result.cookie,'');
  }
});
test('Only validated replacements update a temporary config and clear preserves other variables',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'sirius-test-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const path=join(folder,'mock.env');
  const old=randomUUID();
  await writeFile(path,'OTHER=value\nUPSTOX_ACCESS_TOKEN='+old+'\n');
  const access=sessions('private','http://127.0.0.1:5173',undefined,path,mock(401));
  assert.equal((await call(access,{token:randomUUID(),save:true},'','http://127.0.0.1:5173')).code,401);
  assert.ok((await readFile(path,'utf8')).includes(old));
  const replacement=randomUUID();
  await remember(path,replacement);
  assert.ok((await readFile(path,'utf8')).includes(replacement));
  await remember(path,'');
  assert.equal(await readFile(path,'utf8'),'OTHER=value\nUPSTOX_ACCESS_TOKEN=\n');
});
