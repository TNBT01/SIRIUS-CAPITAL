const { chromium } = await import(process.env.SIRIUS_PLAYWRIGHT_URL || 'playwright');
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,channel:process.env.SIRIUS_BROWSER_CHANNEL});
try {
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error') console.log('BROWSER:',m.text().slice(0,300));});
  await page.addInitScript(()=>localStorage.setItem('sirius-base-settings-1',JSON.stringify({source:'nifty',model:'chronos:small',backend:'wasm',lookback:150,samples:1,batch:1,seed:42,randomSeed:false,btSamples:1,btWindows:1,autoPredict:false,live:true})));
  await page.goto((process.env.SIRIUS_BROWSER_BASE || 'http://127.0.0.1:5173')+'/en/app/?nifty=demo');
  await page.locator('#sc-status').waitFor();
  await page.waitForFunction(()=>document.getElementById('sc-status')?.textContent?.includes('Fictional'),{timeout:20000});
  await page.getByText('View stocks',{exact:true}).click();
  await page.locator('.sc-stock-table tbody tr').first().waitFor();
  assert.equal(await page.locator('.sc-stock-table tbody tr').count(),50);
  await page.getByRole('searchbox',{name:'Search stocks'}).fill('Stock 01');
  assert.equal(await page.locator('.sc-stock-table tbody tr').count(),1);
  await page.getByRole('searchbox',{name:'Search stocks'}).fill('');
  await page.getByRole('button',{name:'Day %',exact:true}).click();
  assert.equal(await page.locator('.sc-stock-table th[aria-sort]').count(),9);
  assert.equal(await page.locator('.sc-stock-table th[aria-sort=descending],.sc-stock-table th[aria-sort=ascending]').count(),1);
  await page.waitForFunction(()=>!document.getElementById('btn-predict')?.disabled,{timeout:20000});
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('sirius-base-settings-1')).model),'kronos:base');
  const workerUrl=page.workers().find(w=>w.url().includes('worker'))?.url();
  assert.ok(workerUrl,'Expected the running inference worker');
  const rejected=await page.evaluate(async url=>{
    const worker=new Worker(url,{type:'module'});
    try {
      return await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('Worker rejection timed out')),10000);
        const results=[];
        worker.onmessage=e=>{
          if(e.data.type==='error') results.push(e.data.message);
          if(results.length===2){clearTimeout(timer);resolve(results);}
        };
        worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
        worker.postMessage({type:'load',id:1,family:'chronos',key:'tiny'});
        worker.postMessage({type:'load',id:2,family:'kronos',key:'mini'});
      });
    } finally { worker.terminate(); }
  },workerUrl);
  assert.ok(rejected.every(e=>e.includes('Only Sirius Base')));
  await page.setViewportSize({width:390,height:844});
  const bounds=await page.locator('.sc-stock-table').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
  assert.ok(bounds.width<=390 && bounds.scroll>bounds.width);
  console.log('Old model setting migration, alternate worker rejection, and mobile table overflow passed.');
  assert.ok(!await page.locator('.brand').innerText().then(s=>s.includes('Powered by Kronos')));
  assert.equal(errors.length,0,errors.join('\n'));
  console.log('Practice app, 50-row table, search, sorting, ready CPU engine, header passed.');
  if (process.env.SIRIUS_SMOKE_SCREENSHOT) await page.screenshot({ path: process.env.SIRIUS_SMOKE_SCREENSHOT });
  // Same-origin API security and Base-only routes, using harmless probes.
  for(const p of ['/.env','/.env.production','/private/members-2026-12-22.csv','/server/start.mjs','/models/mini_lm.onnx','/models/bolt_tiny.onnx']){
    const r=await page.request.get((process.env.SIRIUS_BROWSER_BASE || 'http://127.0.0.1:5173')+''+p);assert.ok([403,404].includes(r.status()),p);
  }
  const status=await page.request.get((process.env.SIRIUS_BROWSER_BASE || 'http://127.0.0.1:5173')+'/api/status');
  assert.equal(status.headers()['cache-control'],'no-store');
  assert.equal((await status.json()).mode,'practice');
  const manifest=await page.request.get((process.env.SIRIUS_BROWSER_BASE || 'http://127.0.0.1:5173')+'/models/manifest.json');
  assert.deepEqual(Object.keys((await manifest.json()).models),['base']);
  const cross=await page.request.get((process.env.SIRIUS_BROWSER_BASE || 'http://127.0.0.1:5173')+'/api/status',{headers:{origin:'https://example.com'}});
  assert.equal(cross.status(),403);
  console.log('Local API guards and Base-only manifest passed.');
} finally { await browser.close(); }
