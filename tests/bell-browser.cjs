// Mobile Chromium with real IndexedDB and test doubles for OS and network.
// No real permission request, subscription, notification or account.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith('http://localhost/app/')&&r.request().isNavigationRequest()?r.fulfill({path:'index.html'}):r.abort());
  await page.goto('http://localhost/app/');
  if(await page.isVisible('#in'))await page.click('#in');
  await page.evaluate(()=>{
   A={name:'Synthetic',phone:'9000000000',token:'fixture'};
   localStorage.setItem('bk_a',JSON.stringify(A));localStorage.setItem('bk_pb','bound');
   D={me:{},ledger:{rows:[],open:0,accts:[]},links:[{id:5,ph:'9000000001',n:'Store'}],
    entries:[{id:80,link:5,amt:100,st:'a',dir:'g',del:'them',d:'2026-01-01'}],
    notes:[{id:2,kind:'msg',name:'Hello <user>',at:Date.now(),seen:1},{id:1,kind:'pay',ph:'9000000001',amt:200,at:Date.now(),seen:1}],
    krs:[{id:3,link:5,f:'Old',t:'New'}],kds:[{id:4,link:5,k:'Name'}],ors:[{id:6,link:5}]};
   V.tab='k';V.pid=0;render();
  });
  await page.evaluate(async()=>{
   const originalFetch=window.fetch,saved=D;
   localStorage.setItem('bk_d',JSON.stringify({u:A.phone,d:saved,r:R}));
   const cached=localStorage.getItem('bk_d');
   for(const raw of ['<html>maintenance</html>', '{}',JSON.stringify({rev:2,entries:[],links:[]})]){
    window.fetch=async()=>new Response(raw,{status:200});
    await sync(1);
    if(D!==saved||localStorage.getItem('bk_d')!==cached)throw Error('Lost last valid snapshot');
   }
   if(!document.body.innerText.includes('Sync incomplete'))throw Error('No sync warning');
   document.querySelector('.cfo button').click();
   window.fetch=originalFetch;
  });
  console.log('Malformed and incomplete responses preserve memory and cache');
  await page.evaluate(()=>{
   sync=async()=>{};
   api=async(path,b)=>{
    if(path!=='/push/open')throw Error('Unexpected API');
    if(b.ref==='n:88')return {type:'n',id:88,note:{id:88,kind:'msg',name:'Older notice',at:Date.now()}};
    if(b.ref==='n:99')throw Object.assign(Error('Expired'),{status:404});
    return {type:b.ref.split(':')[0],id:+b.ref.split(':')[1]};
   };
   Object.defineProperty(Notification,'permission',{configurable:true,value:'denied'});
   bell();
  });
  assert.doesNotMatch(await page.locator('#ov').innerText(),/blocked/);
  assert.match(await page.locator('#ov').innerText(),/Hello <user>/);
  assert.equal(await page.locator('#ov [data-k=pon]').count(),0);
  await page.evaluate(()=>{hideSheet();profile()});
  assert.match(await page.locator("#ov").innerText(),/blocked/);
  await page.evaluate(()=>hideSheet());
  await page.evaluate(async()=>{pendingAlert={owner:A,binding:'bound',ref:'n:88',at:Date.now()};await openAlert()});
  assert.match(await page.locator('#ov').innerText(),/Older notice/);
  await page.evaluate(()=>hideSheet());
  for(const [ref,expected] of [['n:2','Hello <user>'],['r:3','rename khata'],['k:4','delete khata'],['o:6','share a khata'],['e:80','delete']]){
   const text=await page.evaluate(async ref=>{
    pendingAlert={owner:A,binding:'bound',ref,at:Date.now()};
    await openAlert();
    const text=document.activeElement.innerText;
    hideSheet();return text;
   },ref);
   assert(text.includes(expected),ref+' '+text);
  }
  await page.evaluate(()=>{
   receiveAlert({ref:'n:1',binding:'other',at:Date.now()});
   if(pendingAlert||V.pid)throw Error('Stale account opened');
   receiveAlert({ref:'n:1',binding:'bound',at:Date.now()});
  });
  await page.waitForFunction(()=>V.pid===5);
  await page.evaluate(()=>receiveAlert({ref:'t:80',binding:'bound',at:Date.now()}));
  await page.waitForFunction(()=>V.sh?.t==='v'&&V.sh.id===80);
  console.log('Denied permission, Bell, request focus, wrong account, party and entry navigation passed');
  const controls=await page.evaluate(()=>{
   Object.defineProperty(Notification,'permission',{configurable:true,value:'granted'});
   localStorage.setItem('bk_push','1');
   return pAct();
  });
  assert.doesNotMatch(controls,/pdetail|Show notification details|Hide notification details/);
  assert.match(controls,/Turn off/);
  const labels=await page.evaluate(()=>{
   const el=document.createElement('div');
   el.innerHTML=pAct()+pRow(true);
   return [...el.querySelectorAll('.pst,.note')].map(n=>n.textContent.trim());
  });
  assert.deepEqual(labels,['Push alerts are on.','Push alerts are on.']);
  const result=await page.evaluate(async src=>{
   const events={},shown=[],windows=[],messages=[],root='http://localhost/app/';
   const sw={registration:{scope:root+'__push/',showNotification:async(title,options)=>shown.push({title,...options})},
    clients:{matchAll:async()=>windows,openWindow:async url=>messages.push(url)},addEventListener:(kind,fn)=>events[kind]=fn};
   const requests=[],tags=[];
   const fetchMock=async(url,options)=>{
    requests.push(JSON.parse(options.body));
    if(requests.length===1)throw Error('offline');
    return {ok:true};
   };
   const loadWorker=()=>new Function('self','fetch',src)(sw,fetchMock);
   loadWorker();
   const event=(kind,params)=>new Promise(resolve=>events[kind]({...params,waitUntil:resolve}));
   const push=id=>event('push',{data:{json:()=>({id,ref:'n:2',at:101,binding:'bound',sender:'Shop',body:'untrusted',detail:'Exact Bell message'})}});
   await pSave({binding:'bound',details:false});
   await Promise.all(Array.from({length:64},()=>push('one')));
   loadWorker(); // restart the handler while retaining actual browser IndexedDB
   await push('one'); // replay after the first notification was dismissed
   await pSave({binding:'bound',details:true});await push('two');
   await pSave({binding:'bound',details:true});await push('three');
   await pSave({binding:'other',details:true});await push('four');
   await pSave(null);await push('five');
   await pSave({binding:'bound',privacy:'name',details:false});await push('name');
   await pSave({binding:'bound',privacy:'hidden',details:true});await push('private');
   await pSave({binding:'bound',privacy:'invalid',details:true});await push('unknown');
   const click=()=>event('notificationclick',{notification:{close(){},data:shown[0].data}});
   windows.push({url:root+'admin.html',focus:async()=>messages.push('admin')});
   await click();
   windows.push({url:root+'index.html?x',focus:async()=>messages.push('focus'),postMessage:m=>messages.push(m)});
   await click();
   const replacement={toJSON:()=>({endpoint:'new',keys:{auth:'next'}})};
   sw.registration.sync={register:async tag=>tags.push(tag)};
   sw.registration.pushManager={getSubscription:async()=>replacement};
   await pSave({api:root,ep:'old',auth:'first',binding:'bound'});
   await event('pushsubscriptionchange',{newSubscription:replacement});
   loadWorker();
   await event('sync',{tag:tags[0]});
   await event('pushsubscriptionchange',{newSubscription:replacement});
   await pSave(null);
   await event('sync',{tag:tags[0]});
   return {shown,messages,tags,requests};
  },fs.readFileSync('push-sw.js','utf8'));
  assert.deepEqual(result.tags,['bk-push-renew']);
  assert.deepEqual(result.requests.map(r=>r.old),['old','old','new']);
  assert(result.requests.every(r=>r.binding==='bound'));
  assert.equal(result.shown.length,6);assert.equal(result.shown[5].body,'Open Bright Khata to view an update.');
  assert.equal(result.shown[3].body,'Shop');
  assert.equal(result.shown[4].body,'Open Bright Khata to view an update.');
  assert.equal(result.shown[0].body,'Open Bright Khata to view an update.');
  assert.equal(result.shown[1].body,'Exact Bell message');
  assert.equal(result.shown[2].body,'Exact Bell message');
  assert.equal(result.shown[1].timestamp,101);
  assert(result.shown.every(x=>x.icon.endsWith('icon-192.png')&&x.badge&&x.vibrate.length));
  assert(result.messages[0].startsWith('http://localhost/app/#bk-alert='));
  assert.equal(result.messages[1],'focus');
  assert.equal(result.messages[2].alert.ref,'n:2');
  const lifecycle=await page.evaluate(()=>{
   const session=A;
   localStorage.setItem('bk_long','ongoing');
   endSession(false,false,true);
   const expired=[A,localStorage.getItem('bk_a'),localStorage.getItem('bk_push')];
   A=session;
   localStorage.setItem('bk_a',JSON.stringify(A));
   endSession();
   return [expired,localStorage.getItem('bk_push'),localStorage.getItem('bk_long')];
  });
  assert.deepEqual(lifecycle,[[null,null,'1'],null,null]);
  assert.deepEqual(errors,[]);
  console.log('Concurrent deduplication, legacy masking, automatic details, logout, new window and existing window passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
