// Synthetic browser restarts. Worker receipt handling is covered in owner-controls.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
(async()=>{
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'bk-test-'));
 let ctx,first;
 try{
  for(let boot=0;boot<3;boot++){
   ctx=await chromium.launchPersistentContext(profile,{executablePath:process.env.CHROMIUM,serviceWorkers:'block'});
   const p=await ctx.newPage();
   await p.route('**/*',r=>r.request().url()==='http://localhost/index.html'?r.fulfill({path:'index.html',contentType:'text/html'}):r.abort());
   await p.goto('http://localhost/index.html');
   if(await p.isVisible('#in'))await p.click('#in');
   const result=await p.evaluate(async boot=>{
    A={phone:'9000000000',token:'private-token'};
    D={receipts:true,pendingOwner:'test-owner'};
    const requests=[];
    sync=async()=>{};window.confirm=()=>true;
    api0=async(p,b)=>{
     if(p==='/pending/key')return {secret:'af'.repeat(32)};
     requests.push(JSON.stringify(b));
     if(!boot)throw Error('connection lost after send');
     return {ok:1,replayed:true};
    };
    if(!boot){
     const dbSlot=slot;
     slot=async(s,put,...args)=>{if(put)throw Error('QuotaExceededError');return dbSlot(s,put,...args)};
     await api('/ledger/add',{amt:102,note:'Storage failure'},true).catch(()=>{});
     if(requests.length)throw Error('Sent before durable storage');
     slot=dbSlot;
     await api('/ledger/add',{amt:101,note:'private-note'},true).catch(()=>{});
     const stored=await slot(D.pendingOwner);
     if(!stored.cipher||Object.keys(stored).sort().join()!= 'cipher,id,iv')throw Error('unsealed');
    }else{
     D.pendingOwner='different';await recoverWrite();if(failedWrite)throw Error('cross account');
     D.pendingOwner='test-owner';
     if(boot===1){
      Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
      await recoverWrite();
      if(!failedWrite?.locked)throw Error('Missing offline warning');
      delete navigator.onLine;
     }else await recoverWrite();
     if(boot===1)await K.retryWrite();
    }
    return [requests,!!failedWrite,!!await slot('test-owner')];
   },boot);
   if(!boot){first=result[0][0];assert.ok(first);assert.deepEqual(result.slice(1),[true,true])}
   else assert.deepEqual(result,[boot===1?[first]:[],false,false]);
   if(boot===2)assert.deepEqual(await p.evaluate(async()=>{
    D.rev=9;D.lv=7;
    const writes=[];
    api0=async(p,b)=>{
     if(p==='/pending/key')return {secret:'af'.repeat(32)};
     if(p==='/sync')return {rev:10,lv:8};
     writes.push([p,b.operationId===undefined,b.reviewVersion.rev]);
     throw Error('interrupted');
    };
    for(const path of ['/ledger/del','/entry/act','/ledger/revise','/ledger/acc','/party/delete']){
     await api(path,{id:7,expectedLv:7},true).catch(()=>{});
     if(!failedWrite||!await slot(D.pendingOwner))throw Error('Missing encrypted review');
     failedWrite=null;await recoverWrite();
     window.confirm=()=>false;await K.retryWrite();
     if(!await slot(D.pendingOwner))throw Error('Request silently discarded');
     window.confirm=()=>true;await K.retryWrite();
     if(await slot(D.pendingOwner))throw Error('Review not acknowledged');
    }
    return writes;
   }),[['/ledger/del',true,9],['/entry/act',true,9],['/ledger/revise',true,9],['/ledger/acc',true,9],['/party/delete',true,9]]);
   await ctx.close();ctx=null;
  }
  console.log('Three browser starts, owner isolation and exact retry passed');
 }finally{await ctx?.close();fs.rmSync(profile,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
