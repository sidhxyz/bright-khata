// Run with Playwright from the repository root. Only local fixtures are used.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const page=await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(20000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.host==='localhost'&&['/index.html','/admin.html'].includes(url.pathname))
    return route.fulfill({path:url.pathname.slice(1)});
   return route.request().resourceType()==='script'?route.abort():route.fulfill({json:{same:1}});
  });
  const key=k=>page.keyboard.press(k);
  const focused=selector=>page.evaluate(s=>document.activeElement.matches(s),selector);
  await page.goto('http://localhost/index.html');
  await page.getByRole('dialog',{name:'Install Bright Khata'}).waitFor();
  await key('Escape');
  await page.evaluate(()=>{A={name:'Sample',phone:'9000000000',token:'fixture'};render()});
  await page.focus('[data-k=np]');
  await key('Enter');
  await page.getByRole('dialog',{name:'Add party'}).waitFor();
  assert(await focused('#pm'));
  for(const direction of ['Tab','Shift+Tab']){
   for(let i=0;i<5;i++){
    await key(direction);
    assert(await focused('#ov *'));
   }
  }
  await page.focus('#pm');
  await page.evaluate(()=>cfm('Confirm action','Example','Confirm',()=>{}));
  await page.getByRole('alertdialog',{name:'Confirm action'}).waitFor();
  assert(await focused('[data-c="0"]'));
  await key('Escape');
  assert(await focused('#pm'));
  await key('Escape');
  await page.waitForFunction(()=>document.activeElement.matches('[data-k=np]'));
  await page.evaluate(()=>{V.tab='a';render()});
  assert.equal(await page.locator('[role=button] button').count(),0);
  await page.focus('[data-k=adv]');
  await key('Tab');
  assert(await focused('[data-k=acm]'));
  const client=await page.context().newCDPSession(page);
  for(const file of ['index.html','admin.html']){
   if(file==='admin.html'){
    await page.goto('http://localhost/'+file);
    await page.locator('#k').waitFor();
   }
   assert(!/maximum-scale|user-scalable/.test(await page.locator('meta[name=viewport]').getAttribute('content')));
   assert.equal(await page.getByRole('main').count(),1);
   assert.equal(await page.getByRole('heading',{level:1}).count(),1);
   for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:800});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   }
   await client.send('Emulation.setPageScaleFactor',{pageScaleFactor:2});
   assert.equal(await page.evaluate(()=>visualViewport.scale),2);
   await client.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});
  }
  const manifest=JSON.parse(fs.readFileSync('admin.webmanifest','utf8'));
  for(const icon of manifest.icons)assert(fs.existsSync(icon.src));
  assert(fs.existsSync(manifest.start_url)&&fs.existsSync('admin-sw.js'));
  assert.deepEqual(errors,[]);
  console.log('Keyboard, dialogs, landmarks, zoom, viewport and admin asset checks passed');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
