import assert from 'node:assert/strict';
const {chromium} = await import(process.env.SIRIUS_PLAYWRIGHT_URL || 'playwright');
const browser = await chromium.launch({headless:true,channel:process.env.SIRIUS_BROWSER_CHANNEL});
try {
  const page=await browser.newPage({viewport:{width:1366,height:768},acceptDownloads:true});
  const issues=[];
  page.on('pageerror',e=>issues.push(e.message));
  await page.addInitScript(()=>{
    if (!localStorage.getItem('sirius-base-settings-1'))
      localStorage.setItem('sirius-base-settings-1',JSON.stringify({source:'nifty',backend:'wasm',threads:1,samples:1,lookback:32,autoPredict:false,live:true}));
  });
  await page.goto((process.env.SIRIUS_BROWSER_BASE || 'http://127.0.0.1:5173')+'/en/app/?nifty=demo');
  const canvas=page.locator('#chart canvas').first();
  const press=key=>page.locator('[data-action='+key+']').click();
  await canvas.waitFor({timeout:12000});
  await page.waitForFunction(()=>document.getElementById('sc-status').textContent.includes('Fictional'));
  const bounds=async()=>canvas.boundingBox();
  const drag=async(x,y,dx,dy)=>{
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:9});
    await page.mouse.up();
  };
  for(const [width,height] of [[1366,768],[1536,864],[1920,1080],[2560,1440],[1366,768]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(180);
    const result=await page.evaluate(()=>{
      const canvas=document.querySelector('#chart canvas').getBoundingClientRect();
      const panel=document.querySelector('#sc-panel');
      const controls=[...document.querySelectorAll('.sc-controls button,.sc-tools button')];
      const bad=controls.filter(b=>{
        const r=b.getBoundingClientRect();
        return r.width<20||r.x<0||r.right>innerWidth||b.scrollWidth>b.clientWidth+2;
      }).map(b=>b.title);
      return {width:canvas.width,height:canvas.height,top:canvas.top,overflow:document.documentElement.scrollWidth-innerWidth,
        bad,sidebar:panel.clientWidth,excess:panel.scrollWidth-panel.clientWidth};
    });
    console.log(width,height,JSON.stringify(result));
    assert.ok(result.height>250 && result.width>280 && result.overflow<=1);
    assert.deepEqual(result.bad,[]);
    if(process.env.SIRIUS_SCREEN_DIR) await page.screenshot({path:process.env.SIRIUS_SCREEN_DIR+'/phase1-'+width+'.png'});
  }
  await press('expand');
  const before=await bounds();
  const view=()=>canvas.evaluate(c=>c.toDataURL().slice(-4096));
  const image=await view();
  await page.mouse.move(before.x+200,before.y+100);
  await page.mouse.wheel(0,-360);
  await page.waitForTimeout(300);
  assert.notEqual(await view(),image);
  const zoomed=await view();
  await drag(before.x+130,before.y+170,145,32);
  await page.waitForTimeout(250);
  assert.notEqual(await view(),zoomed);
  await press('fit');
  await press('reset');
  await press('plus');
  await press('minus');
  await page.locator('.sc-go').click();
  await page.locator('.sc-tools button[title^=Trend]').first().click();
  await drag(before.x+60,before.y+120,165,48);
  const shapes=()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('drawings')).map(k=>JSON.parse(localStorage[k])));
  const saved=await shapes();
  assert.equal(saved[0].length,1);
  assert.ok(saved[0][0].points.every(p=>p.t>1e12 && p.p>0 && !('x' in p)));
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  assert.equal((await shapes())[0].length,0);
  await page.getByRole('button',{name:'Redo',exact:true}).click();
  await press('sidebar');
  assert.ok((await bounds()).width>before.width);
  await press('sidebar');
  const handle=await page.locator('.sc-resizer').boundingBox();
  await drag(handle.x+4,handle.y+80,-55,0);
  assert.ok((await bounds()).width<before.width);
  await press('fullscreen');
  await page.waitForFunction(()=>!!document.fullscreenElement || !!document.querySelector('.sc-full'));
  await page.keyboard.press('Escape');
  await page.evaluate(async()=>{if(document.fullscreenElement) await document.exitFullscreen()});
  assert.equal(await page.locator('.sc-max').count(),1);
  await press('expand');
  assert.equal(await page.locator('.sc-max').count(),0);
  await page.reload();
  await canvas.waitFor();
  assert.deepEqual(await shapes(),saved);
  await page.locator('#sc-history-tab').click();
  await page.getByRole('searchbox',{name:'Search forecasts'}).fill('2026');
  for (const format of ['CSV','JSON']) {
    const [file] = await Promise.all([page.waitForEvent('download'),page.locator('#tab-history').getByRole('button',{name:format,exact:true}).click()]);
    assert.ok(file.suggestedFilename().endsWith('.'+format.toLowerCase()));
  }
  assert.deepEqual(issues,[]);
  console.log('Navigation, timestamp drawings, persistence, resizing, fullscreen and exports passed.');
} finally {await browser.close();}
