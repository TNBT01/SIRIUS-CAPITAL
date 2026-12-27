import assert from 'node:assert/strict';
import { practice, STEP } from '../src/nifty/core.ts';
const {chromium}=await import(process.env.SIRIUS_PLAYWRIGHT_URL || 'playwright');
const browser=await chromium.launch({headless:true,channel:process.env.SIRIUS_BROWSER_CHANNEL});
const start=Date.parse('2026-03-17T10:15:00+05:30');
const {bars,breadth}=practice();
const key='sirius-base-1-live';
const state={state:'Live',auth:'Authenticated',index:'Live',exchange:2,candles:'Current',fresh:50,missing:0,stale:0,error:''};
try {
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  let boundary=start,lag=true,requests=0;
  await page.addInitScript(({start,state})=>{
    const flags='sirius-base-settings-1';
    if(!localStorage.getItem(flags))localStorage.setItem(flags,JSON.stringify({source:'nifty',backend:'wasm',threads:1,lookback:32,samples:1,batch:1,seed:42,randomSeed:false,autoPredict:true,live:true}));
    // Simulate a client clock five minutes fast.
    window.exchange=start+2000;
    Date.now=()=>window.exchange+300000;
    window.EventSource=class {
      readyState=1;
      constructor(){
        window.pump=(price,stamp=window.exchange)=>{
          this.onmessage?.({data:JSON.stringify({status:{...state,serverNow:window.exchange,indexTime:stamp},index:{price,time:stamp,cp:24600},stocks:[]})});
        };
        this.id=setInterval(()=>window.pump(25002),900);
      }
      close(){clearInterval(this.id);this.readyState=2;}
    };
  },{start,state});
  await page.route('**/api/status',r=>r.fulfill({json:{...state,serverNow:boundary+2000}}));
  await page.route('**/api/breadth?*',r=>r.fulfill({json:breadth.get(boundary)}));
  await page.route('**/api/candles?*',r=>{
    requests++;
    const confirmed=bars.filter(b=>b.t<boundary-(lag?STEP:0));
    return r.fulfill({json:{bars:confirmed,now:boundary+2000,forming:lag?undefined:{t:boundary,o:24998,h:25005,l:24997,c:25000,v:0,a:0}}});
  });
  const ledger=()=>page.evaluate(key=>JSON.parse(localStorage[key]??'[]'),key);
  await page.goto((process.env.SIRIUS_BROWSER_BASE || 'http://127.0.0.1:5173')+'/en/app/?nifty=live');
  await page.waitForFunction(()=>document.querySelector('#sc-clock').textContent.includes('04:58'));
  assert.ok(await page.locator('#btn-predict').isDisabled());
  assert.equal((await ledger()).length,0);
  lag=false;
  await page.waitForFunction(key=>JSON.parse(localStorage[key]??'[]').length===1,key,{timeout:180000});
  const first=(await ledger())[0];
  assert.equal(first.source,'automatic');
  assert.equal(first.target,start);
  assert.equal(first.prior,bars.find(b=>b.t===start-STEP).c);
  assert.equal(first.confirmedAt,start+2000);
  assert.ok(requests>=2);
  const locked=await page.evaluate(key=>localStorage[key+'-chart'],key);
  assert.ok(locked);
  await page.evaluate(()=>{
    window.exchange+=2000;
    window.pump(27500);
    window.pump(24000,window.exchange-1000);
  });
  assert.equal(await page.evaluate(key=>localStorage[key+'-chart'],key),locked);
  assert.ok(await page.locator('#btn-predict').isDisabled());
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#sc-engine').textContent.includes('FORECAST READY'),null,{timeout:60000})
    .catch(async e=>{
      console.log(await page.evaluate(async key=>({
        ledger: JSON.parse(localStorage.getItem(key)??'[]').map(r=>[r.target,r.expired]),
        ready: document.getElementById('sc-engine')?.textContent,
        feed:document.getElementById('sc-connection')?.textContent?.slice(0,90),
        status:document.getElementById('sc-status')?.textContent,
        db:(await indexedDB.databases()).map(d=>d.version),
        mode:location.search
      }),key));
      throw e;
    });
  assert.equal(await page.evaluate(key=>localStorage[key+'-chart'],key),locked);
  assert.equal((await ledger()).length,1);
  boundary+=STEP;
  await page.evaluate(boundary=>{
    window.exchange=boundary+2000;
    window.pump(24983);
    document.dispatchEvent(new Event('visibilitychange'));
  },boundary);
  await page.waitForFunction(key=>JSON.parse(localStorage[key]??'[]')[0]?.actual!=null,key,{timeout:20000}).catch(async e=>{
    console.log('Settlement diagnostic',await page.evaluate(()=>['sc-status','sc-clock','sc-engine','sc-connection','notice'].map(id=>document.getElementById(id)?.textContent.slice(0,112))));
    throw e;
  });
  await page.waitForFunction(key=>JSON.parse(localStorage[key]??'[]').length===2,key,{timeout:180000}).catch(async e=>{
    console.log('Next issuance diagnostic',await page.evaluate(()=>['sc-status','sc-clock','sc-engine','sc-connection','notice','log'].map(id=>document.getElementById(id)?.textContent.slice(-180))));
    throw e;
  });
  const [next,done]=await ledger();
  assert.equal(next.target,start+STEP);
  assert.equal(next.prior,bars.find(b=>b.t===start).c);
  assert.equal(done.pred,first.pred);
  assert.equal(done.actual,next.prior);
  await page.locator('#sc-history-tab').click();
  await page.locator('#tab-history tbody tr').nth(1).getByRole('button',{name:'Review'}).click();
  await page.locator('#sc-return').waitFor({state:'visible'});
  await page.locator('#sc-return').click();
  assert.equal((await ledger()).length,2);
  assert.deepEqual(errors,[]);
  console.log('Automatic targets, delayed confirmation, locked reload, settlement, review, return passed.');
} finally {await browser.close();}
