// Mobile touch gestures against local assets and synthetic accounts only.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  p.setDefaultTimeout(15000);
  await p.route('**/*',r=>r.request().url()==='http://localhost/index.html'?r.fulfill({path:'index.html'}):r.abort());
  await p.goto('http://localhost/index.html');
  if(await p.isVisible('#in'))await p.click('#in');
  await p.evaluate(()=>{
   A={phone:'9000000000',name:'Fixture'};
   const accts=Array.from({length:30},(_,i)=>({id:i+1,name:'Bank '+(i+1),kind:'b',ob:0}));
   D={me:{},entries:[],links:[],ledger:{rows:[],accts,open:0}};
   V.tab='l';render();xfSheet();
  });
  const session=await p.context().newCDPSession(p);
  async function drag(selector,delta){
   const box=await p.locator(selector).boundingBox();
   const x=box.x+box.width/2,y=box.y+(delta<0?box.height-35:20);
   const touch=(type,dy)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y:y+dy}]});
   await touch('touchStart',0);
   for(let i=1;i<=10;i++)await touch('touchMove',i*delta/10);
   await p.waitForTimeout(160);
   await touch('touchEnd',0);
   await p.waitForTimeout(200);
  }
  await p.fill('#xa','126.50');await p.fill('#xn','Draft');
  for(const id of ['#xddf','#xddt']){
   await p.tap(id+' .ddb');await p.waitForTimeout(450);
   const list=id+' .ddl';
   await drag(list,-160);
   const before=await p.locator(list).evaluate(el=>el.scrollTop);
   assert(before>0);
   await drag(list,120);
   assert(await p.isVisible(list),id+' dismissed while scrolling back');
   assert(await p.locator(list).evaluate(el=>el.scrollTop)<before);
   await p.locator(list).evaluate(el=>el.scrollTop=0);
   await drag(list,130);
   assert(await p.isVisible(list),id+' dismissed at top');
   const option=p.locator(list+' [data-k=xdo]').nth(id==='#xddf'?12:18);
   const value=Number(await option.getAttribute('data-v'));
   await option.tap();
   assert.equal(await p.evaluate(key=>V.sh[key],id==='#xddf'?'from':'to'),value);
   assert.equal(await p.inputValue('#xa'),'126.50');
   assert.equal(await p.inputValue('#xn'),'Draft');
   console.log(id,'scroll, top overscroll, selection and draft passed');
  }
  await p.locator('#ov .sh').evaluate(el=>el.scrollTop=0);
  await drag('#ov .sh .top',130);
  assert(!await p.isVisible('#ov'),'Header swipe should dismiss');
  console.log('Intentional dismissal passed');
  await p.evaluate(()=>lSheet('o'));
  await p.tap('#ldd .ddb');await p.waitForTimeout(450);
  await drag('#ldd .ddl',130);
  assert(await p.isVisible('#ldd .ddl'));
  await p.tap('#ov .top .x');
  assert(!await p.isVisible('#ov'));
  console.log('Ledger dropdown and close button passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
