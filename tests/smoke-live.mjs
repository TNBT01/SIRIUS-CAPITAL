const { chromium } = await import(process.env.SIRIUS_PLAYWRIGHT_URL || 'playwright');
import assert from 'node:assert/strict';
import { practice, STEP } from '../src/nifty/core.ts';
const t=Date.parse('2026-03-17T10:15:00+05:30');
const {bars,breadth}=practice(), completed=bars.filter(b=>b.t<t);
const full=breadth.get(t), partial={...full,missing:1,up:full.up-1,list:full.list.map((r,i)=>i===0?{...r,change:null}:r)};
const q=full.list.map((r,i)=>({name:r.name,symbol:r.name,company:r.name,price:r.price,cp:r.price/1.005,time:t+1000,feedTime:t+1000,source:'stream',fresh:true}));
const state={state:'Live',auth:'Authenticated',index:'Live',indexTime:t+1000,feedTime:t+1000,candles:'Current',confirmed:t,fresh:50,stale:0,missing:0,error:''};
const browser=await chromium.launch({headless:true,channel:process.env.SIRIUS_BROWSER_CHANNEL});
try {
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 let complete=false,breadthCalls=0;
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR:',e.message);});
 await page.addInitScript(({t,state,q})=>{
   localStorage.setItem('sirius-base-settings-1',JSON.stringify({source:'nifty',backend:'wasm',threads:1,lookback:32,samples:1,batch:1,btSamples:1,btWindows:1,seed:42,randomSeed:false,autoPredict:false,live:true}));
   Date.now=()=>t+1000;
   class MockEventSource {
     static OPEN=1;
     readyState=1;
     constructor(){
       const emit=()=>this.onmessage?.({data:JSON.stringify({status:state,index:{price:25001,time:t+1000},stocks:q})});
       this.timer=setInterval(emit,1000);setTimeout(emit,10);
     }
     close(){clearInterval(this.timer);this.readyState=2;}
   }
   window.EventSource=MockEventSource;
 },{t,state,q});
 await page.route('**/api/status',r=>r.fulfill({json:state}));
 await page.route('**/api/candles?*',r=>r.fulfill({json:{bars:completed,now:t+1000}}));
 await page.route('**/api/breadth?*',r=>{breadthCalls++;return r.fulfill({json:complete?full:partial});});
 await page.route('https://**/*',async r=>{
   if(r.request().url().includes('/api/v3/klines')) return r.fulfill({json:completed.slice(-200).map(c=>[c.t,c.o,c.h,c.l,c.c,100,c.t+STEP,100])});
   if(r.request().url().includes('/api/v3/ticker')) return r.fulfill({json:[{symbol:'BTCUSDT',quoteVolume:'10000'}]});
   return r.abort();
 });
 await page.routeWebSocket('wss://**/*',ws=>ws.close());
 await page.goto((process.env.SIRIUS_BROWSER_BASE || 'http://127.0.0.1:5173')+'/en/app/?nifty=live');
 await page.waitForFunction(()=>!document.getElementById('btn-predict')?.disabled,{timeout:30000});
 await page.waitForFunction(()=>document.querySelector('.sc-signal')?.textContent==='Unavailable');
 assert.match(await page.locator('#sc-connection').innerText(),/50\/50 fresh/);
 await page.locator('#btn-predict').click();
 await page.locator('#btn-backtest').evaluate(el=>el.click());
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('sirius-base-1-live')||'[]').length===1,null,{timeout:180000});
 const getLedger=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('sirius-base-1-live')));
 const first=await getLedger();
 assert.equal(first[0].target,t);
 assert.equal(first[0].breadth.missing,1);
 console.log('Issued one real Base forecast with 49/50 closed pairs.');
 complete=true;
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('sirius-base-1-live')||'[]')[0]?.breadth?.missing===0,null,{timeout:25000});
 const second=await getLedger();
 const forecastFields=r=>{const {breadth,breadthAt,...f}=r;return f;};
 assert.deepEqual(forecastFields(first[0]),forecastFields(second[0]));
 assert.equal(second.length,1);
 assert.ok(breadthCalls>=2);
 console.log('Matching 50th pair updated breadth and preserved the exact saved forecast.');
 await page.waitForFunction(()=>document.getElementById('sc-cancel-test')?.hidden,null,{timeout:180000});
 assert.match(await page.locator('#tab-backtest').innerText(),/Sirius Base/i);
 console.log('Separate real CPU backtest completed while live forecast was active.');
 await page.locator('#sc-bitcoin').click();
 await page.waitForFunction(()=>document.getElementById('sc-index')?.getAttribute('aria-pressed')==='false');
 await page.locator('#sc-index').click();
 await page.waitForFunction(()=>document.getElementById('sc-index')?.getAttribute('aria-pressed')==='true');
 await page.waitForFunction(()=>document.querySelector('#sc-switch [aria-pressed=true]')?.textContent==='Upstox live');
 assert.equal((await getLedger()).length,1);
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('BTC -> NIFTY restored live mode and the original single forecast.');
} finally {await browser.close();}
