// Node 24, synthetic responses only. No network, credentials or device storage.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'),vm=require('node:vm');
const read=file=>readFileSync(file,'utf8'),html=read('index.html');
const section=(start,end)=>{
 const from=html.indexOf(start),to=html.indexOf(end,from);
 assert(from>=0&&to>from,start);return html.slice(from,to)
};
const scope='https://example.invalid/khata/',page=scope+'index.html';
const release=version=>new Response("<html><script>const BUILD='"+version+"';</script></html>");

async function lookup(){
 const m='9000000001',button={},pr={querySelector:()=>button},save={},input={value:m};
 const sheet={},ctx={V:{sh:sheet},A:{phone:'9000000000'},D:{links:[]},esc:String,
  $:id=>({'#pr':pr,'#pm':input,'#psb':save}[id]),setTimeout:()=>{},msg:(id,text)=>{ctx.error=text}};
 vm.runInNewContext(section('async function plook','function entrySheet'),ctx);
 for(const status of [503,429,0]){
  ctx.api=async()=>{throw Object.assign(new Error('offline'),{status})};
  await ctx.plook(m);assert(ctx.error);assert(save.disabled);assert.equal(sheet.found,null);
  assert.match(pr.innerHTML,/Retry lookup/);assert.doesNotMatch(pr.innerHTML,/Not on Bright/);
 }
 ctx.api=async()=>({});await ctx.plook(m);assert(save.disabled);
 ctx.api=async()=>({found:1,name:'Sam'});await button.onclick();
 assert.equal(sheet.found,1);assert(!save.disabled);assert.match(pr.innerHTML,/Sam/);
 let finish;
 ctx.api=()=>new Promise(resolve=>{finish=resolve});
 const pending=ctx.plook(m);
 ctx.api=async()=>({found:0});await ctx.plook(m);
 finish({found:1,name:'Stale'});await pending;
 assert.equal(sheet.found,0);assert(!save.disabled);assert.match(pr.innerHTML,/Not on Bright/)
}

async function updates(){
 const current=html.match(/const BUILD='([^']+)'/)[1],next=current+'.1';
 let available=current,notice={id:17,min:next,force:1},dialog=false,shellUpdates=0,reloads=0;
 const reg={scope,active:{scriptURL:scope+'sw.js'},update:async()=>{shellUpdates++}};
 const ctx={API:'fixture',URL,location:{href:page,reload(){reloads++}},navigator:{serviceWorker:{getRegistration:async s=>{assert.equal(s,scope);return reg}}},
  document:{getElementById:()=>dialog?{}:null},setTimeout:f=>{f()},clearTimeout(){},
  fetch:async path=>path==='index.html'?release(available):Response.json({fu:notice})};
 vm.createContext(ctx);
 vm.runInContext(section('const BUILD=', 'function updWatch(reg)'),ctx);
 vm.runInContext('showUpd=()=>{dialogState(UPN,!!FU?.force)}',ctx);
 ctx.dialogState=(v,force)=>{dialog={v,force}};
 await ctx.chkForce(1);assert(!dialog);
 available=next;await ctx.chkForce(1);assert.deepEqual(dialog,{v:next,force:true});
 notice=null;await ctx.chkForce(1);assert.deepEqual(dialog,{v:next,force:false});
 dialog=false;await ctx.chkBuild(1);await ctx.chkForce(1);assert.deepEqual(dialog,{v:next,force:false});
 const button={textContent:'Update',querySelector:()=>null},say=t=>{ctx.message=t};
 available=current;await ctx.doUpdate(button,say);assert.equal(reloads,0);assert(!button.disabled);
 available=next;reg.update=async()=>{throw new Error('failed')};
 await ctx.doUpdate(button,say);assert.equal(reloads,0);assert(!button.disabled);
 reg.update=async()=>{shellUpdates++};
 await ctx.doUpdate(button,say);assert.equal(reloads,1);assert.equal(shellUpdates,1)
}

async function serviceWorker(){
 const listeners={},values=new Map([[page,'previous shell'],[scope+'other','other asset']]);
 let response;
 const cache={async match(k){if(values.has(k))return new Response(values.get(k))},
  async put(k,r){values.set(k,await r.text())},async add(){}};
 const ctx={location:new URL(page),URL,Request,caches:{async open(name){assert.equal(name,'bk-offline-v2');return cache}},
  fetch:async()=>{if(!response)throw Error('offline');return response.clone()},
  self:{registration:{scope},clients:{async claim(){}},addEventListener:(name,fn)=>listeners[name]=fn}};
 vm.runInNewContext(read('sw.js'),ctx);
 const lifecycle=event=>new Promise(resolve=>listeners[event]({waitUntil:resolve}));
 const load=(url,init)=>{let result;listeners.fetch({request:new Request(url,init),respondWith:r=>{result=r}});return result};
 await lifecycle('activate');
 await assert.rejects(lifecycle('install'),/offline/);
 assert.equal(await (await load(scope)).text(),'previous shell');
 response=new Response('failed',{status:503});
 await assert.rejects(lifecycle('install'),/unavailable/);
 assert.equal(await (await load(page+'?v=2')).text(),'previous shell');
 response=new Response('login',{status:403});assert.equal((await load(scope)).status,403);
 response=new Response('incomplete');
 await assert.rejects(lifecycle('install'),/unavailable/);
 await load(page);assert.equal(values.get(page),'previous shell');
 assert.equal(load(page,{cache:'no-store'}),undefined);
 for(const url of [scope+'admin.html',scope+'speed.html','https://example.invalid/index.html'])assert.equal(load(url),undefined);
 response=release('2');await lifecycle('install');
 response=null;assert.match(await (await load(scope)).text(),/BUILD='2'/);
 assert.equal(values.get(scope+'other'),'other asset');
 ctx.caches.open=async()=>{throw Error('storage blocked')};
 response=release('3');assert.match(await (await load(page)).text(),/BUILD='3'/)
}

async function diagnostics(){
 const lines=[],node={append:p=>lines.push(p.textContent)};
 await vm.runInNewContext(read('speed.html').match(/<script>([\s\S]*?)<\/script>/)[1],{
  document:{getElementById:()=>node,createElement:()=>({})},performance,
  fetch:async()=>new Response('down',{status:503})});
 assert.equal(lines.length,9);
 for(const t of lines.slice(0,3))assert.match(t,/Network test fail.*503/);
 for(const t of lines.slice(3,8))assert.match(t,/error 503/)
}
async function clickDestination(){
 const listeners={},root='https://example.invalid/app/';
 const events=[],tabs=['admin.html','speed.html','index.html?x=1'].map(path=>({url:root+path,focus:()=>events.push(path)}));
 const self={registration:{scope:root+'__push/'},addEventListener:(k,f)=>listeners[k]=f,
  clients:{matchAll:async()=>tabs,openWindow:url=>events.push(url)}};
 vm.runInNewContext(read('push-sw.js'),{self,URL});
 let pending;
 const click=()=>{listeners.notificationclick({notification:{close(){}},waitUntil:p=>pending=p});return pending};
 await click();tabs.pop();await click();
 assert.deepEqual(events,['index.html?x=1',root]);
}
(async()=>{await clickDestination();await lookup();await updates();await serviceWorker();await diagnostics();
 console.log('Lookup, update prompts, shell isolation, offline fallback and 503 diagnostics passed')
})().catch(e=>{console.error(e);process.exitCode=1});
