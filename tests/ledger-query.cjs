// Synthetic Chromium only. Run from the repository root.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const p=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',timezoneId:'Asia/Kolkata',reducedMotion:'reduce'});
  await p.route('**/*',r=>r.request().url()==='http://localhost/index.html'?r.fulfill({path:'index.html'}):r.abort());
  p.setDefaultTimeout(5000);
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-28T09:00Z'));
  await p.goto('http://localhost/index.html');if(await p.isVisible('#in'))await p.click('#in');
  await p.evaluate(()=>{
   A={name:'Test owner',phone:'9000000000',token:'isolated'};
   V.tab='l';V.f={k:'all'};V.lt='all';V.lq='';V.expFilters={};
   D={rev:1,lv:1,me:{phone:A.phone},links:[],entries:[],income:true,expenses:true,notes:[],krs:[],kds:[],ors:[],
    ledger:{set:1,open:0,accts:[{id:1,kind:'b',name:'Savings',ob:60000,od:'2026-12-28'}],rows:[]}};
   R=1;
   D.pendingOwner='owner';D.cursor=2111;D.ledgerQuery=1;
   const row=id=>({id,amt:101,dir:'o',acc:1,note:'Tea '+id,d:tod(),running:-101*id});
   D.ledger.rows=Array.from({length:50},(_,i)=>row(2111-i));
   D.ledger.pages=[{size:2111,n:2111,acc:1,i:0,o:213211,tags:0,income:0,spent:0}];
   window.calls=[];let paused=false;
   api=async(path,b)=>{
    calls.push([path,b.after?.id]);
    const pdf=path==='/ledger/export',i=b.after?.id||(pdf?0:2112);
    if(!pdf&&path!=='/ledger/query')throw Error('Unexpected hydration');
    if(pdf&&i===1000&&!paused){paused=true;throw Error('interrupted')}
    return {cursor:2111,lv:1,stats:{n:2111,net:-213211,i:0,o:213211,closing:-213211,prior:0},
     rows:Array.from({length:pdf?Math.min(1000,2111-i):Math.min(50,i-1)},(_,j)=>row(pdf?i+1+j:i-1-j))};
   };
   render();
  });
  await p.fill('#lq','Tea');
  await p.waitForFunction(()=>queryState()?.rows.length===50&&document.body.innerText.includes('Filtered Total'));
  await p.locator('.ledger-pages').evaluate(el=>el.scrollTop=el.scrollHeight);
  await p.waitForFunction(()=>queryState()?.rows.length===100);
  const result=await p.evaluate(async()=>{
   try{await exportLedger();throw Error('Unexpected completion')}catch(e){if(e.message!=='interrupted')throw e}
   const x=await exportLedger();
   if(x.rows.length!==2111||new Set(x.rows.map(e=>e.id)).size!==2111)throw Error('Export missing entries');
   const impact=deletePreview(D.ledger.rows.slice(0,2));
   if(!impact.includes(sfmt(60000-213211+202)))throw Error('Grouped account impact');
   const stale=queryState();
   const before=stale.rows.length;
   const request=receiveLedger(stale);
   V.lq='Other';
   try{await request;throw Error('Stale search accepted')}catch(e){if(!e.message.includes('Selection changed'))throw e}
   if(stale.rows.length!==before)throw Error('Stale rows appended');
   return calls;
  });
  assert.deepEqual(result.filter(a=>a[0]==='/ledger/export').map(a=>a[1]),[undefined,1000,1000,2000]);
  assert.ok(result.every(a=>['/ledger/query','/ledger/export'].includes(a[0])));
  await p.evaluate(async()=>{
   V.lq='Tea';V.sh=null;V.tab='l';
   const s=queryState(),original=api;
   api=async()=>{throw Error('Offline')};
   await readMatches(s);
   if(!s.error||s.rows.length||!document.body.innerText.includes('Incomplete history'))throw Error('False completeness');
   api=original;sync=async()=>{};
   window.dispatchEvent(new Event('online'));
  });
  await p.waitForFunction(()=>!queryState().error&&queryState().rows.length===50);
  // A resumed export hitting its window must pause and reject changed
  // ownership or revision before another page can leave the browser.
  const pace=await p.evaluate(async()=>{
   const e=queryState(true),old=window.setTimeout;
   e.window=Date.now();e.requests=250;
   let delay=0;const n=calls.length;
   window.setTimeout=(fn,ms)=>{delay=ms;D.lv++;fn()};
   try{await receiveLedger(e);throw Error('Stale export continued')}
   catch(err){if(!err.message.includes('Selection changed'))throw err}
   finally{window.setTimeout=old}
   return delay>59000&&delay<=61000&&n===calls.length;
  });
  assert.equal(pace,true);
  assert.deepEqual(errors,[]);
  console.log('Search input, next 50, stale response, grouped preview and resumed PDF source passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
