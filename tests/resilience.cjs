// Node + Playwright, local fixture only. No external URLs are loaded.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const ctx=await browser.newContext({serviceWorkers:'block',timezoneId:'Asia/Kolkata'});
  await ctx.route('**/*',r=>r.request().url()==='http://localhost/index.html'?r.fulfill({path:'index.html'}):r.abort());
  const open=async()=>{
   const p=await ctx.newPage();
   await p.goto('http://localhost/index.html');
   if(await p.isVisible('#in'))await p.click('#in');
   await p.evaluate(()=>{
    A={phone:'9000000000',name:'Local',token:'synthetic'};
    window.dataAt=(rev,amt)=>({rev,lv:rev,me:{phone:A.phone},income:true,entries:[],links:[],notes:[],krs:[],kds:[],ors:[],
     ledger:{open:0,accts:[],rows:[{id:1,d:'2026-03-01',acc:0,amt,expense:'Food',dir:'o'}]}});
    D=dataAt(1,100);R=1;
   });
   return p;
  };
  const a=await open(),b=await open();
  await a.evaluate(()=>storeSession({...A,password:'ignore',cred:'ignore',code:'ignore'}));
  assert.equal(await a.evaluate(()=>localStorage.bk_a.includes('ignore')),false);
  // Both signed-in tabs must have received the login before racing writes.
  await b.waitForFunction(()=>JSON.parse(localStorage.bk_a||"null")?.token===A.token);
  await Promise.all([a,b].map((p,i)=>p.evaluate(async n=>{
   R=n;D=dataAt(R,100*n);await cacheSnapshot();
  },i+2)));
  await Promise.all([a,b].map(p=>p.waitForFunction(()=>JSON.parse(localStorage.bk_d||"null")?.r===3,null,{timeout:3000})));
  await a.evaluate(()=>cacheSnapshot());
  assert.equal(await a.evaluate(()=>JSON.parse(localStorage.bk_d).r),3);
  const observed=await a.evaluate(async()=>{
   const current=localStorage.bk_d,write=Storage.prototype.setItem,now=Date.now;
   R=4;D=dataAt(R,400);
   for(const name of ['AbortError','QuotaExceededError']){
    try{
     Storage.prototype.setItem=()=>{throw new DOMException('interrupted',name)};
     await cacheSnapshot();
    }finally{Storage.prototype.setItem=write}
    if(localStorage.bk_d!==current)throw Error('Previous snapshot lost');
   }
   const original=api;
   try{
    api=async()=>{throw Error('offline')};
    const start=now();
    for(const days of [1,7,14,28]){
     Date.now=()=>start+days*86400000;
     await sync();
     if(R!==4||D.ledger.rows[0].amt!==400)throw Error('Offline mutation');
    }
    api=async()=>({same:1,rev:4});
    await sync();
    await navigator.locks.request('bk-snapshot',()=>{});
    const retried=JSON.parse(localStorage.bk_d).r;
    api=async()=>dataAt(5,501);
    await sync();
    await navigator.locks.request('bk-snapshot',()=>{});
    const stored=JSON.parse(localStorage.bk_d);
    return [retried,stored.r,stored.d.ledger.rows[0].amt,validSync(dataAt(2,200))];
   }finally{api=original;Date.now=now}
  });
  assert.deepEqual(observed,[4,5,501,false]);
  await b.evaluate(()=>cacheSnapshot());
  assert.equal(await a.evaluate(()=>JSON.parse(localStorage.bk_d).r),5);
  // Simulate an old tab without Web Locks committing after the newer tab.
  await b.evaluate(()=>localStorage.setItem('bk_d',JSON.stringify({u:A.phone,r:3,d:D})));
  await b.waitForFunction(()=>JSON.parse(localStorage.bk_d).r===5,null,{timeout:3000});
  const cold=await ctx.newPage();
  await cold.goto('http://localhost/index.html');
  assert.deepEqual(await cold.evaluate(()=>[R,D.ledger.rows[0].amt]),[5,501]);
  await cold.close();
  // A stale tab hydrating its own full ledger must not evict a newer page.
  await a.evaluate(async()=>{
   const d=dataAt(6,600);
   d.ledger.rows=Array.from({length:50},(_,i)=>({...d.ledger.rows[0],id:51-i}));
   d.ledger.pages=[{size:51,n:51,i:0,o:30600,tags:51,income:0,spent:30600,acc:0}];
   localStorage.setItem('bk_page',JSON.stringify({r:6,u:A.phone,d}));
   await cacheSnapshot();
  });
  assert.equal(await a.evaluate(()=>JSON.parse(localStorage.bk_page||'null')?.r),6);
  const paged=await ctx.newPage();
  await paged.goto('http://localhost/index.html');
  assert.deepEqual(await paged.evaluate(()=>[R,D.ledger.rows.length,D.ledger.rows[0].amt]),[6,50,600]);
  await paged.close();
  await a.evaluate(()=>localStorage.removeItem('bk_page'));
  const sockets=await a.evaluate(async()=>{
   const saved=api,Socket=window.WebSocket;
   let tickets=0,opened=0,reads=0,failed=false;
   const sent=[];
   window.WebSocket=class{
    constructor(){if(!failed){failed=true;throw Error('transient')};opened++;this.readyState=1;sent.push(this)}
    close(){this.readyState=3;this.onclose()}
   };
   try{
    api=async path=>{
     if(path==='/ws/ticket'){tickets++;return {t:'test'}}
     if(path==='/sync'){reads++;return dataAt(reads>=3?7:6,600)}
     throw Error('Unexpected route');
    };
    for(let i=0;i<100;i++)ws();
    await Promise.resolve();await Promise.resolve();
    if(!wsRetry)throw Error('No recovery after construction failure');
    for(let i=0;i<80;i++)ws();
    await Promise.resolve();
    const first=WS;
    first.onopen();
    for(let i=0;i<100;i++)first.onmessage({data:'{"r":6}'});
    while(SB)await SB;
    if(reads!==1||R!==6)throw Error('Repeated snapshot for a covered burst');
    first.onmessage({data:'{"r":7}'});
    first.onmessage({data:'{"r":7}'});
    while(SB)await SB;
    first.close();
    for(let i=0;i<100;i++)ws();
    await Promise.resolve();
    const second=WS;
    first.onclose();first.onopen();first.onmessage({data:'{"r":8}'});
    return [tickets,opened,reads,R,WS===second,!!wsRetry];
   }finally{WS=null;clearTimeout(wsRetry);wsRetry=0;api=saved;window.WebSocket=Socket}
  });
  assert.deepEqual(sockets,[3,2,3,7,true,false]);
  await a.evaluate(()=>{
   V.expFilters={};
   const rows=D.ledger.rows;
   rows.push({...rows[0],id:2,amt:25,dir:'i'});
   const check=(ids,amount)=>{
    const div=document.createElement('div');div.innerHTML=expenseView();
    const seen=[...div.querySelectorAll('[data-k=expEdit]')].map(e=>e.dataset.id).join(',');
    if(seen!==ids||div.querySelector('.sum b').textContent!==sfmt(amount))throw Error('Stale totals or order '+seen);
   };
   check('2,1',-575);
   rows[0].d='2026-04-01';rows[0].amt=50;check('1,2',-25);
   rows[0].pend=1;check('2',25);
   rows[0].pend=0;rows[0].expense=null;check('2',25);
   rows[0]={...rows[1],id:4,amt:15};check('4,2',40);
   V.expFilters={query:'01/03/2026'};check('4,2',40);
   rows.reverse();check('4,2',40);
   rows.pop();check('2',25);
  });
  console.log('Revision order, interrupted writes, 28 simulated days, cold cache, socket bursts and in-place edits passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
