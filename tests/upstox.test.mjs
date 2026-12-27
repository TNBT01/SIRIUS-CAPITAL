import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { credential, createBlank } from '../server/credentials.mjs';
import { blockedPath, modelPath } from '../server/access.mjs';
import { INDEX, makeMarket, verifyMemberKeys } from '../server/market.mjs';
import { decodeFrame, ticker, mergeQuote } from '../server/ticks.mjs';
import { attachBreadth, agreement, measure, practice, record, STEP } from '../src/nifty/core.ts';
import { percent } from '../src/nifty/stocks.ts';
import { loadSettings, saveSettings, shareUrl } from '../src/settings.ts';

test('Practice never reads a token; private precedence, exclusive creation and raw tokens', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sirius-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, '.env');
  assert.equal(await credential(false, dir, { UPSTOX_ACCESS_TOKEN: 'process-mock' }, () => assert.fail()), '');
  await createBlank(path);
  assert.equal(await readFile(path, 'utf8'), 'UPSTOX_ACCESS_TOKEN=\n');
  await writeFile(path, 'UPSTOX_ACCESS_TOKEN=file-mock\n');
  await createBlank(path);
  assert.equal(await readFile(path, 'utf8'), 'UPSTOX_ACCESS_TOKEN=file-mock\n');
  assert.equal(await credential(true, path, { UPSTOX_ACCESS_TOKEN: ' process-mock ' }, () => assert.fail()), 'process-mock');
  assert.equal(await credential(true, path, { UPSTOX_ACCESS_TOKEN: '  ' }, () => assert.fail()), 'file-mock');
  await writeFile(path, 'UPSTOX_ACCESS_TOKEN=\n');
  assert.equal(await credential(true, path, {}, async () => 'prompt-mock'), 'prompt-mock');
  assert.equal(await readFile(path, 'utf8'), 'UPSTOX_ACCESS_TOKEN=\n');
  await assert.rejects(() => credential(true, path, {}, async () => 'Bearer mock'), /raw Analytics Token/);
});
test('private paths and alternate model files cannot be served', () => {
  for (const path of ['/.env', '/.env.production', '/%2eenv.local', '/private/members.csv', '/@fs/C:/PRIVATE/x.csv', '/server/start.mjs', '/data/a.zip', '/a%5c.env', '/.git/config']) assert.ok(blockedPath(path), path);
  for (const path of ['/models/mini_lm.onnx','/models/bolt_tiny.onnx','/models/tok2k_enc.onnx','/models/../.env']) assert.ok(!modelPath.test(path));
  assert.ok(modelPath.test('/models/base_lm.onnx'));
  assert.ok(modelPath.test('/models/tokbase_enc.onnx'));
});

const t = Date.parse('2026-03-17T10:15:00+05:30');
const roster = Array.from({ length: 50 }, (_, i) => ({ name: 'M' + i, symbol: 'M' + i, company: 'Company ' + i, isin: 'INE' + String(i).padStart(9,'0') }));
const key = m => 'NSE_EQ|' + m.isin;
function iv(v) {
  const bytes = [];
  while (v >= 128) { bytes.push(v % 128 + 128); v = Math.floor(v / 128); }
  bytes.push(v);
  return Buffer.from(bytes);
}
const num = (tag, v) => Buffer.concat([iv(tag * 8), iv(v)]);
const box = (tag, ...parts) => {
  const b = Buffer.concat(parts);
  return Buffer.concat([iv(tag * 8 + 2), iv(b.length), b]);
};
const dbl = (tag, v) => { const b = Buffer.alloc(9); b[0] = tag * 8 + 1; b.writeDoubleLE(v,1); return b; };
const entry = (k, p, at, cp) => box(2, box(1, Buffer.from(k)), box(2, box(1, dbl(1,p), ...(at ? [num(2,at)] : []), ...(cp == null ? [] : [dbl(4,cp)]))));
const frame = (type, at, ...entries) => Buffer.concat([num(1,type), num(3,at), ...entries]);
const marketInfo = (at, state) => frame(2, at, box(4, ...['NSE_EQ','NSE_INDEX'].map(s => box(1, box(1,Buffer.from(s)), num(2,state)))));

test('V3 protobuf all keys, distinct feed time, partial frames and missing close', () => {
  const q = decodeFrame(frame(1,t+100,entry(INDEX,23000,t,22900),entry(key(roster[0]),100,null,null)));
  assert.equal(q.quotes.length,2);
  assert.deepEqual(q.quotes[0],{ key: INDEX, price:23000, time:t, feedTime:t+100, cp:22900, source:'stream' });
  assert.equal(q.quotes[1].time,null);
  assert.equal(q.quotes[1].cp,null);
  assert.deepEqual(decodeFrame(marketInfo(t,2)).status,{ NSE_EQ:2, NSE_INDEX:2 });
  assert.throws(() => decodeFrame(Buffer.from([18,127])));
  const old=q.quotes[0];
  assert.equal(mergeQuote(old, {...old,time:t-1},t+100),old);
  assert.equal(mergeQuote(old, {...old,feedTime:t-1},t+100),old);
  assert.equal(mergeQuote(old,old,t+100),old);
  assert.equal(mergeQuote(old,{...old,time:t+100,feedTime:t+100,price:23001,cp:null},t+100).cp,22900);
});

class Client extends EventEmitter {
  messages = [];
  writeHead() {}
  write(s) { this.messages.push(JSON.parse(s.slice(6))); }
  get last() { return this.messages.at(-1); }
}
test('one shared 51-key socket, initial versus live, partial updates, stale, reconnect and closure', async tctx => {
  let clock = t+1000, auths=0;
  const sockets=[];
  class Socket {
    constructor() { sockets.push(this); this.sent=[]; }
    send(value) { this.sent.push(JSON.parse(value.toString())); assert.ok(Buffer.isBuffer(value)); }
    close() {}
    emit(data) { this.onmessage({data}); }
  }
  const broker={ connected:true, status:()=>({auth:'Authenticated',candles:'Current',confirmed:t,error:''}),
    members:async()=>roster, authorize:async()=>{auths++;return {authorized_redirect_uri:'wss://mock.upstox.com/feed?code=never-expose'};} };
  const stream=ticker(broker,{clock:()=>clock,Socket,retryMs:5});
  const a=new Client(),b=new Client();
  tctx.after(()=>{a.emit('close');b.emit('close');});
  stream(a);stream(b);
  await new Promise(r=>setImmediate(r));
  assert.equal(sockets.length,1);assert.equal(auths,1);
  let ws=sockets[0];ws.onopen();ws.onopen();
  assert.equal(ws.sent.length,1);assert.equal(new Set(ws.sent[0].data.instrumentKeys).size,51);
  ws.emit(marketInfo(t,2));
  ws.emit(frame(0,t,entry(INDEX,23000,t,22900),...roster.map(m=>entry(key(m),100,t,99))));
  assert.equal(stream.status().fresh,0);assert.equal(stream.status().state,'Waiting for data');
  ws.emit(frame(1,t+100,entry(INDEX,23001,t+100,22900),...roster.map(m=>entry(key(m),101,t+100,99))));
  assert.equal(stream.status().state,'Live');assert.equal(stream.status().fresh,50);
  ws.emit(frame(1,t+200,entry(key(roster[0]),102,t+200,null),entry('NSE_EQ|UNKNOWN',55,t+200,50)));
  const c=new Client();stream(c);
  assert.equal(c.last.stocks.length,50);
  assert.equal(c.last.stocks[0].price,102);assert.equal(c.last.stocks[0].cp,99);
  assert.equal(c.last.stocks[49].price,101);
  assert.ok(!JSON.stringify(c.last).includes('never-expose'));
  c.emit('close');
  clock+=31000;assert.equal(stream.status().fresh,0);assert.equal(stream.status().state,'Stale');
  ws.onclose();assert.equal(stream.status().state,'Reconnecting');
  await new Promise(r=>setTimeout(r,30));
  assert.equal(sockets.length,2);assert.equal(auths,2);
  ws=sockets[1];ws.onopen();assert.equal(ws.sent.length,1);
  assert.equal(stream.status().fresh,0);
  ws.emit(marketInfo(clock,3));assert.equal(stream.status().state,'Market closed');
  a.emit('close');b.emit('close');
  assert.equal(ws.onmessage,null);
});

test('rate limit cooldown and rejected authorization redact input', async () => {
  let calls=0, now=t;
  const m=makeMarket('secret-mock',{clock:()=>now,web:async()=>{calls++;return {ok:false,status:429,headers:new Headers({'retry-after':'45'})};}});
  await assert.rejects(()=>m.authorize(),/429/);await assert.rejects(()=>m.authorize(),/429/);
  assert.equal(calls,1);now+=46000;await assert.rejects(()=>m.authorize(),/429/);assert.equal(calls,2);
  const bad=makeMarket('secret-mock',{web:async()=>({ok:false,status:401})});
  await assert.rejects(()=>bad.authorize(),/401/);assert.equal(bad.status().auth,'Auth failed');
  assert.ok(!JSON.stringify(bad.status()).includes('secret-mock'));
  const offline=makeMarket('');assert.equal(ticker(offline).status().state,'Missing token');
});

test('49 matching pairs become 50 without changing forecast, wrong cutoff or history count', async () => {
  let now=t+1000, delayed=true;
  const rows=practice().bars.map(b=>[new Date(b.t).toISOString(),b.o,b.h,b.l,b.c,100,0]);
  const web=async url=>{
    const data=rows.slice(-75);
    return {ok:true,json:async()=>({status:'success',data:{candles:delayed && url.includes(roster[49].isin)?data.filter(r=>Date.parse(r[0])!==t-STEP):data}})};
  };
  const m=makeMarket('mock',{clock:()=>now,web,roster:async()=>roster,pause:async()=>{}});
  const list=[], forecast={mode:'live',target:t,prior:100,pred:102,up:.55,open:100,high:103,low:99,close:102};
  assert.ok(record(list,{...forecast}));
  const first=await m.breadth(t);
  assert.equal(first.missing,1);assert.equal(first.list.length,50);assert.equal(agreement(first,2),'Unavailable');
  assert.ok(attachBreadth(list[0],first,now));
  assert.equal(first.list.find(x=>x.name===roster[49].name).change,null);
  delayed=false;now+=4000;
  const second=await m.breadth(t);
  assert.equal(second.missing,0);assert.ok(attachBreadth(list[0],second,now));
  assert.ok(['Agree','Conflict','Mixed'].includes(agreement(second,2)));
  assert.equal(list.length,1);assert.ok(!record(list,{...forecast,pred:80}));
  assert.ok(!attachBreadth(list[0],first,now+100));
  assert.ok(!attachBreadth(list[0],measure(t-STEP,[]),now+100));
  const {breadth,breadthAt,...saved}=list[0];assert.deepEqual(saved,forecast);assert.equal(breadthAt,now);
  assert.equal(percent(110,100),10.000000000000009);assert.equal(percent(100,0),null);
  const z=measure(t,[{name:'Zero',before:100,close:99,time:t-STEP,vol:30,priorVol:0}]);
  assert.equal(z.list[0].volumeChange,null);
});

test('old saved model and shared links migrate only model preferences', t => {
  const stored={source:'binance',model:'chronos:tiny',interval:'15m',seed:123,temperature:.7,backend:'wasm'};
  const items=new Map([['sirius-base-settings-1',JSON.stringify(stored)]]);
  for (const [key,value] of Object.entries({localStorage:{getItem:k=>items.get(k),setItem:(k,v)=>items.set(k,v)},location:{hash:'#model=kronos:small',pathname:'/en/app/',search:'?nifty=live',origin:'http://localhost'},history:{replaceState:(_a,_b,url)=>assert.equal(url,'/en/app/?nifty=live')}})) {
    const desc=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>desc?Object.defineProperty(globalThis,key,desc):delete globalThis[key]);
  }
  const s=loadSettings();
  assert.deepEqual({...stored,model:'kronos:base'},Object.fromEntries(Object.keys(stored).map(k=>[k,s[k]])));
  saveSettings({...s,model:'kronos:mini'});
  assert.equal(JSON.parse(items.get('sirius-base-settings-1')).model,'kronos:base');
  assert.ok(!shareUrl({...s,model:'kronos:mini'}).includes('model='));
});

test('Upstox instrument master verifies active NSE equity keys, rejecting gaps or duplicates', () => {
  const master = roster.map(m => ({ segment: 'NSE_EQ', instrument_type: 'EQ', instrument_key: key(m), isin: m.isin }));
  assert.ok(verifyMemberKeys(roster, master).every(m => m.instrumentVerified));
  assert.throws(() => verifyMemberKeys(roster, master.slice(1)), /conflicts/);
  assert.throws(() => verifyMemberKeys(roster, [...master, master[0]]), /conflicts/);
});

test('Same trade time keeps distinct prices in delivery order, rejects older feed timestamps',()=>{
  const now=Date.now();
  const first={time:now,feedTime:now,price:100,source:'stream',cp:90};
  const second=mergeQuote(first,{...first,price:101,feedTime:now+1},now+2);
  assert.equal(second.price,101);
  assert.equal(mergeQuote(second,first,now+2),second);
  assert.equal(mergeQuote(second,{...second},now+2),second);
});
