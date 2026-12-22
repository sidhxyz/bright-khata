// Exercise both actual service workers on isolated loopback without subscribing.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const assets={'index.html':'text/html','push-sw.js':'application/javascript','sw.js':'application/javascript',
 'manifest.webmanifest':'application/manifest+json','icon-192.png':'image/png','icon-512.png':'image/png'};
const server=http.createServer((req,res)=>{
 const file=req.url.split('?')[0].slice(1)||'index.html';
 if(!Object.hasOwn(assets,file)){res.writeHead(404);res.end();return}
 res.setHeader('Content-Type',assets[file]+'; charset=UTF-8');
 res.end(fs.readFileSync(file));
});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const root='http://127.0.0.1:'+server.address().port+'/';
  const context=await browser.newContext();
  await context.route('**/*',r=>r.request().url().startsWith(root)?r.continue():r.abort());
  const p=await context.newPage();p.setDefaultTimeout(12000);
  await p.goto(root);
  const build=await p.evaluate(()=>BUILD);
  assert.ok(build);
  const scopes=await p.evaluate(async()=>{
   await navigator.serviceWorker.ready;
   const old=await navigator.serviceWorker.register('push-sw.js',{scope:'__push/'});
   await new Promise(resolve=>{
    const w=old.installing||old.waiting||old.active;
    if(w.state==='activated')return resolve();
    w.addEventListener('statechange',()=>{if(w.state==='activated')resolve()});
   });
   const push=await pReg();
   if(push.active.scriptURL!==pushScript())throw Error('Old push worker remained active');
   const sub={endpoint:'fixture',toJSON:()=>({keys:{auth:'fixture'}})};
   localStorage.setItem('bk_detail','1');localStorage.setItem('bk_pb','fixture');localStorage.setItem('bk_pe','fixture');
   const cfg={binding:'fixture',details:false,ep:'fixture',auth:'fixture'};
   await pSave(cfg);
   if(await pReady(push,sub))throw Error('Stale details accepted');
   await pSave({...cfg,details:true});
   if(!await pReady(push,sub))throw Error('Matching details not recognized');
   await pSave(null);
   if(await push.pushManager.getSubscription())throw Error('Unexpected subscription');
   return (await navigator.serviceWorker.getRegistrations()).map(r=>r.scope).sort();
  });
  assert.deepEqual(scopes,[root,root+'__push/']);
  await p.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js'));
  await context.setOffline(true);
  await p.reload();
  assert.equal(await p.evaluate(()=>BUILD),build);
  await context.setOffline(false);await p.reload();
  assert.equal(await p.evaluate(()=>BUILD),build);
  console.log('Both workers activated, app scope retained, offline and online reload passed');
 }finally{server.close();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
