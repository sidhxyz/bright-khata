// Run with node tests/viewport.cjs or BROWSER=webkit node tests/viewport.cjs.
const assert=require('node:assert/strict');
const engine=process.env.BROWSER||'chromium';
(async()=>{
 const browser=await require('playwright')[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM}:{});
 try{
  for(const width of [320,360,390,430]){
   const p=await browser.newPage({viewport:{width,height:740},hasTouch:true,isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
   await p.route('**/*',r=>{
    const url=new URL(r.request().url());
    return url.origin==='http://localhost'&&['/index.html','/admin.html'].includes(url.pathname)
     ?r.fulfill({path:url.pathname.slice(1)}):r.abort();
   });
   async function check(name){
    const issues=await p.evaluate(()=>{
     const field=document.querySelector('dialog[open] input:not([type=hidden]),#ov:not([hidden]) input:not([type=hidden]),.sr input');
     if(field && field.getClientRects().length)field.focus();
     const issues=[],meta=document.querySelector('meta[name=viewport]').content;
     if(!meta.includes('width=device-width')||/maximum-scale|user-scalable/.test(meta))issues.push(meta);
     if(Math.abs(visualViewport.scale-1)>0.01)issues.push('focus zoom');
     if(document.documentElement.scrollWidth>innerWidth+1)issues.push('page overflow');
     for(const el of document.querySelectorAll('input,textarea,select,button,.sh,.cfc,dialog')){
      if(!el.getClientRects().length)continue;
      const style=getComputedStyle(el),label=el.id||el.className||el.tagName;
      if(style.touchAction!=='manipulation')issues.push(label+' touch');
      if(el.matches('input:not([type=checkbox]):not([type=radio]),select,textarea')){
       if(parseFloat(style.fontSize)<16)issues.push(label+' '+style.fontSize);
       const box=el.getBoundingClientRect();
       if(box.left< -1||box.right>innerWidth+1)issues.push(label+' overflow');
      }
     }
     return issues;
    });
    assert.deepEqual(issues,[],width+' '+name+' '+issues.join(', '));
   }
   await p.goto('http://localhost/index.html');
   if(await p.isVisible('#in'))await p.click('#in');
   await check('login');
   await p.evaluate(n=>{
    A={phone:'9000000000',name:'Test',token:'fixture'};
    D={rev:2,lv:3,income:true,links:Array.from({length:n},(_,i)=>({id:i+1,ph:String(9100000000+i),n:['Aarav Shah','Aditi Kumar','Anita Verma','Dev Patel','Farah Ali','Isha Jain','Kavya Rao','Neel Mehta'][i]||'Customer '+(i+1),hideUpi:i%3===1})),me:{phone:A.phone,upi:'fixture@test'},entries:[{id:1,d:'2026-09-01',st:'a',link:1,amt:10000,dir:'g',note:'Delivery',mine:true}],ledger:{open:50000,set:1,rows:[{id:1,acc:0,dir:'o',note:'Lunch',amt:12500,d:'2026-09-01',expense:'Food'}],accts:[]}};
    V.tab='l';V.f={k:'all'};api=async()=>({ok:1});sync=async()=>{};render()
   },100);
   for(const tab of 'kxlas'){
    await p.evaluate(t=>{V.tab=t;render()},tab);
    await check(tab);
   }
   for(const [name,show] of Object.entries({
    customer:()=>partySheet(),filter:()=>filterSheet(),accountFilter:()=>asSheet(),
    account:()=>accSheet(),profile:()=>profile(),upi:()=>K.upiAccess(),
    category:()=>expenseSheet(LG().rows[0]),ledger:()=>lSheet('o',LG().rows[0]),
    party:()=>{V.tab='k';V.pid=1;render();entrySheet('o')}
   })){
    await p.evaluate(show);
    await check(name);
    if(name==='ledger'){
     await p.click('[data-k=ldl]');
     await check('confirmation');
     await p.click('[data-c="0"]');
    }
    await p.evaluate(()=>hideSheet());
   }
   await p.goto('http://localhost/admin.html');
   await check('admin');
   await p.evaluate(()=>{
    K=(Date.now()+100000)+'.fixture';
    H.ux({dataset:{ph:'9000000000'}});
   });
   await check('admin dialog');
   await p.close();
   console.log(engine,width,'passed');
  }
 }finally{await browser.close()}
})();
