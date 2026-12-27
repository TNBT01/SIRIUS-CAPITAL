import { publicationScores,validateBackup } from '../src/nifty/metrics.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { STEP, regular, validTarget, record, settle, type Entry } from '../src/nifty/core.ts';
import { clock, ExchangeClock, Forming, timing, encodeForecast, decodeForecast } from '../src/nifty/live.ts';
import { metrics, period, cells, columns, exportRows } from '../src/nifty/metrics.ts';
import { drawingKey, readShapes } from '../src/drawings.ts';
const t = Date.parse('2026-03-17T10:15:00+05:30');
const candle = {t,o:100,h:106,l:99,c:105,v:23,a:2323};
const row:Entry = {mode:'live',model:'Kronos Base',target:t,issued:t+4000,prior:100,pred:103,up:.5,lo:99,hi:105,
  latency:900,paths:20,context:150,late:false};

test('countdown derives every reading from the exchange timestamp including after sleep',()=>{
  const exchange = new ExchangeClock();
  exchange.sync(t,t-2010,t-1990);
  assert.equal(exchange.offset,2000);
  exchange.sync(t,t,t+9000);
  assert.equal(exchange.offset,2000);
  assert.deepEqual([0,60000,150000,299999,300000,8*STEP+60000].map(ms=>clock(t+ms).text),['05:00','04:00','02:30','00:01','05:00','04:00']);
  assert.equal(clock(t+240000).tone,'soon');
  assert.equal(clock(t+290000).tone,'urgent');
  assert.equal(clock(t,60000).text,'01:00');
  assert.equal(clock(t,3600000,t).text,'01:00:00');
  assert.equal(regular(t-12*STEP),true);
  assert.equal(regular(t-13*STEP),false);
  assert.equal(regular(t+63*STEP),false);
  assert.equal(regular(t+4*86400000),false);
});
test('forming candle rejects stale, duplicate and reversed ticks and stays out of the confirmed context',()=>{
  const feed=new Forming();
  assert.equal(feed.tick(100,t,t),true);
  assert.equal(feed.tick(105,t+800,t+1000),true);
  assert.equal(feed.tick(105,t+800,t+1000),false);
  assert.equal(feed.tick(104,t+800,t+1000),true);
  assert.equal(feed.tick(105,t+800,t+1000),true);
  assert.equal(feed.tick(88,t+400,t+1000),false);
  assert.equal(feed.tick(75,t+1200,t+60000),false);
  assert.equal(feed.tick(NaN,t+1201,t+1300),false);
  assert.equal(feed.tick(98,t+1400,t+1500),true);
  const rest={...candle,o:102};
  feed.recover(rest,t+2000);
  assert.equal(feed.partial,false);
  assert.deepEqual(feed.bar,{...rest,l:98,c:98});
  assert.equal(rest.c,105);
  assert.equal(feed.tick(103,t+STEP,t+STEP),true);
  assert.equal(feed.partial,true);
  assert.equal(feed.bar?.o,103);
  assert.equal(feed.bar?.h,103);
  feed.envelope({t:t+STEP,time:t+STEP,o:97,h:112,l:91,c:103});
  assert.equal(feed.bar?.o,97);
  assert.equal(feed.bar?.h,112);
  assert.equal(feed.bar?.l,91);
  feed.envelope({t:t+STEP,time:t+STEP,o:5,h:1,l:102,c:103});
  assert.equal(feed.bar?.h,112);
  assert.equal(feed.tick(999,t+STEP-1,t+STEP+100),false);
  const closed=[{...candle,t:t-STEP}];
  assert.equal(validTarget(closed,t,t+1,true),true);
  assert.equal(validTarget([...closed,candle],t,t+1,true),false);
  assert.equal(validTarget([{...candle,t:t-STEP*2}],t,t+1,true),false);
  assert.equal(validTarget(closed,t+STEP,t+STEP+1,true),false);
  assert.equal(validTarget(closed,t,t+STEP,true),false);
});
test('locked issue survives serialization without changing samples or allowing duplicate replacement',()=>{
  const rows:Entry[]=[];
  const f={anchor:{...candle,t:t-STEP,c:100},times:[t],median:0,q:[Float64Array.of(103)],paths:[Float32Array.of(1.25)]};
  const data=encodeForecast({issued:row.issued,f});
  assert.deepEqual(decodeForecast(data,row),f);
  assert.equal(decodeForecast(data,{...row,target:t+STEP}),null);
  assert.equal(decodeForecast(data,{...row,pred:103.00001}),null);
  assert.ok(record(rows,{...row}));
  assert.equal(record(rows,{...row,pred:500}),false);
  assert.equal(settle(rows,[{...candle,t:t-STEP}]),false);
  assert.equal(settle(rows,[candle]),true);
  assert.equal(settle(rows,[{...candle,c:104}]),false);
  assert.deepEqual([rows[0]!.pred,rows[0]!.actual,rows[0]!.actualLow,rows[0]!.actualHigh],[103,105,99,106]);
});
test('configurable delay, confirmed target, issue times and expiration',()=>{
  const marks=[10,60];
  assert.deepEqual([0,10001,60001,STEP].map(ms=>timing(t,t+ms,marks)),['On time','Delayed','Late','Expired']);
  assert.equal(timing(t,t+15000,[20,40]),'On time');
});
test('accuracy, session filters, matched baseline, coverage, timing and zero denominators',()=>{
  const entries=[{...row,actual:105,delay:2},{...row,target:t+STEP,actual:99,delay:10},{...row,target:t+STEP*2},
    {...row,actual:900,expired:true}];
  const m=metrics(entries);
  assert.equal(m.mae,3);
  assert.equal(m.rmse,Math.sqrt(10));
  assert.equal(m.base,3);
  assert.equal(m.skill,0);
  assert.equal(m.accuracy,50);
  assert.equal(m.coverage,100);
  assert.equal(m.midpoint,6);
  assert.equal(m.p95,9.6);
  assert.equal(m.pending,1);
  assert.equal(m.expired,1);
  assert.equal(metrics([{...row,actual:100}]).skill,null);
  assert.equal(metrics([{...row,actual:0}]).mape,null);
  assert.equal(metrics([]).mae,null);
  assert.equal(period(entries,'Today','','',t).length,4);
  assert.equal(period(entries,'Custom','2026-03-18').length,0);
  assert.equal(period(entries,'2')[0]!.target,t+STEP*2);
});
test('history exports full precision, timestamps and escaped fields',()=>{
  const r={...row,actual:104.123456789,model:'Base, "X"'};
  const status=()=> 'On time';
  assert.equal(cells(r,status()).length,columns.length);
  assert.match(exportRows([r],'csv',status),/"Base, ""X"""/);
  assert.equal(JSON.parse(exportRows([r],'json',status))[0].actual,r.actual);
});
test('drawing storage uses financial coordinates and distinct symbol and interval keys',()=>{
  const points=[{t,p:24930.625},{t:t+STEP,p:24945.0125}];
  const raw=JSON.stringify([{kind:'Trend',points,levels:[]}]);
  assert.deepEqual(readShapes(raw)[0]!.points,points);
  assert.throws(()=>readShapes('[{"kind":"Trend","points":[{"x":1,"y":2}]}]'));
  assert.notEqual(drawingKey('BTC:5m'),drawingKey('BTC:15m'));
});

test('A revision retains the issued prediction and the first confirmed result',()=>{
  const ledger=[{...row}];
  assert.equal(settle(ledger,[candle],true),true);
  assert.equal(settle(ledger,[{...candle,c:104}],true),true);
  assert.equal(ledger[0]?.pred,row.pred);
  assert.equal(ledger[0]?.revisions?.[0]?.close,candle.c);
  assert.equal(ledger[0]?.actual,104);
  assert.equal(settle(ledger,[{...candle,c:104}],true),false);
});
test('Remaining movement and original direction use different references',()=>{
  const observations=[{...row,actual:104,publicationPrice:105},{...row,expired:true,publicationPrice:98,actual:105}];
  assert.equal(publicationScores(observations,false).accuracy,100);
  assert.equal(publicationScores(observations,true).accuracy,0);
  const result=validateBackup(exportRows([row],'json',()=> 'On time'),'live');
  assert.equal(result[0]?.target,row.target);
  assert.equal(result[0]?.model,'Sirius Base');
  assert.throws(()=>validateBackup(JSON.stringify([row,row]),'live'));
  assert.throws(()=>validateBackup(JSON.stringify([row]),'demo'));
});
