import assert from 'node:assert/strict';
const { chromium }=await import(process.env.SIRIUS_PLAYWRIGHT_URL || 'playwright');
const browser=await chromium.launch({headless:true,channel:process.env.SIRIUS_BROWSER_CHANNEL || 'chrome'});
const origin=process.env.SIRIUS_BROWSER_BASE || 'http://127.0.0.1:5173';
const faults=[];
try {
  const page=await browser.newPage();
  page.on('pageerror',e=>faults.push(e.message));
  page.on('console',e=>{if (e.type()==='error') faults.push(e.text().slice(0,110));});
  page.on('response',r=>{if (r.status()>=400) faults.push(r.status()+' '+new URL(r.url()).pathname);});
  await page.addInitScript(()=>localStorage.setItem('sirius-base-settings-1',JSON.stringify({source:'nifty',backend:'wasm',threads:1,samples:1,lookback:32,autoPredict:false,live:true})));
  for (const [width,height] of [[1366,768],[1536,864],[1920,1080],[2560,1440]]) {
    await page.setViewportSize({width,height});
    await page.goto(origin+'/en/app/?nifty=demo');
    await page.locator('#chart canvas').first().waitFor({timeout:12000});
    await page.evaluate(()=>document.fonts.ready);
    const sample=await page.evaluate(()=> {
      const box=id=>document.querySelector(id).getBoundingClientRect();
      const canvas=box('#chart canvas'), controls=box('#btn-predict'), header=box('header');
      const visible=[...document.querySelectorAll('button')].filter(b=>b.offsetWidth && b.offsetHeight &&
        b.getBoundingClientRect().top<innerHeight && b.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
      return {loadMs:Math.round(performance.now()),width:canvas.width,height:canvas.height,
        overflow:document.documentElement.scrollWidth-innerWidth,overlap:controls.right>innerWidth||controls.top<header.bottom-1,
        hidden:visible.filter(b=>b.getBoundingClientRect().right>innerWidth+1 && !b.closest('[role=tablist]') &&
          !b.closest('[hidden]') && ![...document.querySelectorAll('nav,div')].some(e=>e.contains(b)&&
             ['auto','scroll'].includes(getComputedStyle(e).overflowX))).map(b=>b.id||b.title||b.textContent.slice(0,25)),
        identity:document.title.startsWith('SIRIUS CAPITAL') && !/kronos|chronos/i.test(document.title+document.body.innerText)};
    });
    console.log(width,height,JSON.stringify(sample));
    assert.ok(sample.identity&&sample.width>300&&sample.height>140&&!sample.overlap&&sample.overflow<=1);
    assert.deepEqual(sample.hidden,[]);
    await page.locator('#sc-history-tab').click();
    await page.getByRole('searchbox').first().fill('test');
    await page.locator('#tab-history').evaluate(el=>el.scrollTop=el.scrollHeight);
  }
  const fake = crypto.randomUUID();
  await page.route('**/api/status',r=>r.fulfill({json:{mode:'hosted',auth:'Missing token'}}));
  await page.route('**/api/session',async r=>{
    const req=r.request();
    assert.equal(req.method(),'POST');
    assert.ok(!req.url().includes(fake));
    assert.equal(req.postDataJSON().save,false);
    await r.fulfill({status:401,json:{error:'Authentication failed. Check or renew your token.'}});
  });
  await page.reload();
  const form=page.locator('dialog.sc-auth');
  await form.waitFor({timeout:6500});
  const field=form.locator('input[aria-label*="Token" i]');
  assert.equal(await field.getAttribute('type'),'password');
  await field.fill(fake);
  await form.getByRole('button',{name:'Show',exact:true}).click();
  assert.equal(await field.getAttribute('type'),'text');
  await form.getByRole('button',{name:'Hide',exact:true}).click();
  await form.getByRole('button',{name:'Connect Upstox',exact:true}).click();
  await form.getByText(/Authentication failed/).waitFor({timeout:7000});
  assert.equal(await field.inputValue(),'');
  assert.equal(await page.evaluate(mock=>JSON.stringify([localStorage,sessionStorage]).includes(mock),fake),false);
  await form.getByRole('button',{name:/without Upstox/}).click();
  await page.locator('#chart canvas').first().waitFor();
  assert.deepEqual(faults.filter(s=>!s.includes('401')),[]);
} finally {await browser.close();}
