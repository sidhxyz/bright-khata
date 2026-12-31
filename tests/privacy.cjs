// Run from the repository root with Playwright and Chromium available.
// Optionally supply JSPDF_FILE pointing to the pinned CDN build for an offline PDF test.
const {chromium}=require('playwright');
const fs=require('node:fs'), assert=require('node:assert/strict');
const headers=fs.readFileSync('_headers','utf8').split('\n');
function rules(path){
 const table={};
 for(const key of ['/*',path]){
  let i=headers.indexOf(key);
  assert(i>=0);
  while(headers[++i]?.startsWith('  ')){
   const [name,...value]=headers[i].trim().split(': ');
   table[name]=value.join(': ');
  }
 }
 return table;
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const ctx=await browser.newContext({serviceWorkers:'block'});
  const errors=[];
  ctx.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
  await ctx.addInitScript(()=>{window.violations=[];addEventListener('securitypolicyviolation',e=>violations.push(e.effectiveDirective))});
  await ctx.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.host==='localhost'&&['/index.html','/admin.html','/speed.html'].includes(u.pathname))
    return route.fulfill({path:u.pathname.slice(1),headers:rules(u.pathname)});
   if(u.host==='cdnjs.cloudflare.com'&&process.env.JSPDF_FILE)
    return route.fulfill({path:process.env.JSPDF_FILE,contentType:'application/javascript',headers:{'access-control-allow-origin':'*'}});
   if(u.host==='accounts.google.com')return route.abort();
   return route.fulfill({json:{same:1}});
  });
  const page=await ctx.newPage();
  const home='http://localhost/index.html';
  await page.goto(home);
  await page.evaluate(()=>{
   A={name:'Fixture',phone:'9000000000',token:'local-only'};
   D={links:[],entries:[],me:{phone:A.phone},ledger:{rows:[],accts:[]}};
   localStorage.setItem('bk_a',JSON.stringify(A));
   localStorage.setItem('bk_d',JSON.stringify({u:A.phone,d:D,r:1}));
   localStorage.setItem('bk_seen','{}');
   localStorage.setItem(labelKey(ATK),JSON.stringify({fixture:'Private'}));
   render();
  });
  if(process.env.JSPDF_FILE){
   await page.evaluate(()=>{
    D.links=[{id:1,n:'Customer',ph:'9000000001'}];
    D.entries=[{id:1,link:1,amt:5025,dir:'r',d:tod(),st:'a',note:'Received'}];
    D.ledger.rows=[{id:1,acc:0,amt:12345,dir:'i',d:tod(),note:'Sales'}];
   });
   for(const kind of ['Ledger','Statement']){
    const pending=page.waitForEvent('download',{timeout:5000});
    await page.evaluate(async k=>dl(await (k==='Ledger'?mkLPdf():mkPdf(D.links[0]))),kind);
    const download=await pending;
    assert.equal(await download.failure(),null);
    assert(download.suggestedFilename().startsWith(kind+'-'));
    assert.equal(fs.readFileSync(await download.path()).subarray(0,5).toString(),'%PDF-');
   }
  }
  // Never persist a partial Khata update beside the previous Ledger.
  const evidence=await page.evaluate(()=>{
   D.links=[{id:1,n:'Customer',ph:'9000000001'}];D.entries=[];
   D.ledger={open:0,accts:[],rows:[]};R=40;
   const prior=JSON.stringify({u:A.phone,d:D,r:R});
   localStorage.setItem('bk_d',prior);
   const row={id:5,f:D.links[0].ph,amt:101,d:tod(),dir:'g'};
   const ok=ltLive({r:41,e:row});
   const intact=localStorage.getItem('bk_d')===prior;
   const bad=ltLive({r:41,e:{...row,t:'u',amt:'101'}});
   return [ok,intact,bad,D.entries[0].amt];
  });
  assert.deepEqual(evidence,[true,true,false,101]);
  assert(await page.evaluate(async()=>{
   const original=Storage.prototype.setItem,prior=localStorage.getItem('bk_d');
   try{
    Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')};
    await cacheSnapshot();
   }finally{Storage.prototype.setItem=original}
   if(localStorage.getItem('bk_d')!==prior)return false;
   const user=localStorage.getItem('bk_a');
   localStorage.setItem('bk_a',JSON.stringify({...A,token:'another-session'}));
   await cacheSnapshot();
   localStorage.setItem('bk_a',user);
   if(localStorage.getItem('bk_d')!==prior)return false;
   await cacheSnapshot();
   return JSON.parse(localStorage.getItem('bk_d')).d.entries.length===1;
  }));
  const other=await ctx.newPage();
  await other.goto(home);
  assert.equal(await other.evaluate(()=>ATM().fixture),'Private');
  await page.evaluate(async()=>{
   partySheet();
   const original=fetch;
   window.fetch=async()=>Response.json({error:'Session expired'},{status:401});
   try{await api('/sync',{},true)}catch{}finally{window.fetch=original}
  });
  await other.waitForFunction(()=>!A,null,{timeout:4000});
  for(const tab of [page,other]){
   assert(await tab.evaluate(()=>!A&&!D.ledger&&document.querySelector('#ov').hidden&&
    ['bk_a','bk_seen','bk_d'].every(k=>localStorage.getItem(k)===null)));
   assert.deepEqual(await tab.evaluate(()=>violations),[]);
  }
  assert(await page.evaluate(()=>{A={phone:'9000000001'};return !ATM().fixture}));
  await page.goto('http://localhost/admin.html');
  assert(await page.isVisible('#k'));
  await page.evaluate(()=>{
   K=(Date.now()+200)+'.test';BN=[{id:1}];NT='sample';TP={phone:'9000000000',pw:'fixture'};
   sessionStorage.setItem('bk_adm',K);watchExpiry();
  });
  await page.waitForFunction(()=>!K,null,{timeout:3000});
  assert(await page.evaluate(()=>!BN.length&&!NT&&!TP&&!sessionStorage.getItem('bk_adm')));
  assert.deepEqual(await page.evaluate(()=>violations),[]);
  // Admin session can remain valid after a temporary linking password expires.
  assert(await page.evaluate(()=>{
   K=(Date.now()+60000)+'.test';
   TP={phone:'9000000000',pw:'fixture',exp:Date.now()-1};T='users';render();
   watchExpiry();
   const expired=!TP&&!!K&&!document.querySelector('[data-k=tc]');clearAdmin();return expired;
  }));
  await page.goto('http://localhost/speed.html');
  assert.deepEqual(await page.evaluate(()=>violations),[]);
  assert.deepEqual(errors,[]);
  console.log('Privacy checks passed'+(process.env.JSPDF_FILE?' including PDF download':' (PDF skipped)'));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
