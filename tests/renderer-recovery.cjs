// Isolated persistent Chromium profile, no live requests. Stop only this test renderer.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bk-render-'));
 let ctx,mutations=0;
 try{
  for(let boot=0;boot<2;boot++){
   ctx=await chromium.launchPersistentContext(dir,{executablePath:process.env.CHROMIUM,serviceWorkers:'block'});
   const p=await ctx.newPage();
   p.setDefaultTimeout(10000);
   await p.route('**/*',r=>r.request().url()==='http://localhost/index.html'?r.fulfill({path:'index.html'}):r.abort());
   await p.goto('http://localhost/index.html');
   if(await p.isVisible('#in'))await p.click('#in');
   await p.exposeFunction('sent',()=>++mutations);
   await p.evaluate(()=>{
    A={phone:'9000000000',token:'mock'};D={pendingOwner:'fixture-1',rev:1,lv:1,receipts:true,accountReceipts:1};
    sync=async()=>{};
    api0=async(p,b)=>{
     if(p==='/pending/key')return {secret:'cc'.repeat(32)};
     if(p==='/pending/status')return {committed:true};
     await window.sent();window.inFlight=true;
     return new Promise(()=>{});
    };
   });
   if(!boot){
    await p.evaluate(()=>{void api('/ledger/acc',{act:'add',name:'test',amt:1},true)});
    await p.waitForFunction(()=>window.inFlight);
    const cdp=await ctx.newCDPSession(p);
    const crashed=p.waitForEvent('crash');
    cdp.send('Page.crash').catch(()=>{});await crashed;
   }else{
    const result=await p.evaluate(async()=>{
     await recoverWrite();
     if(failedWrite?.path!=='/ledger/acc')throw Error('Pending request missing');
     let prompt;window.confirm=s=>{prompt=s;return false};
     await K.retryWrite();
     if(!await slot(D.pendingOwner))throw Error('Cleared without approval');
     window.confirm=()=>true;await K.retryWrite();
     return [prompt.includes('already saved'),!!await slot(D.pendingOwner)];
    });
    assert.deepEqual(result,[true,false]);assert.equal(mutations,1);
   }
   await ctx.close();ctx=null;
  }
  console.log('Renderer interruption, cold restart, acknowledgment and no re-execution passed');
 }finally{await ctx?.close();fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
