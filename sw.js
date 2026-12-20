/* Keep one last good copy of each shell asset. Scope every key to this app's
   registration and preserve existing offline copies across worker upgrades. */
const CACHE='bk-offline-v2',SHELL=['index.html','manifest.webmanifest','icon-192.png','icon-512.png'];
const scoped=path=>new URL(path,self.registration.scope).href;
const isIndex=u=>u===scoped('./')||u===scoped('index.html');
async function validIndex(response){
 if(!response.ok||response.status!==200)return false;
 if(response.redirected&&!isIndex(response.url))return false;
 const text=await response.clone().text();
 return /\bconst BUILD='\d+(?:\.\d+)*'/.test(text)&&/<\/html>\s*$/i.test(text)
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 const url=scoped('index.html'),html=await fetch(url,{cache:'reload'});
 if(!await validIndex(html))throw new Error('App shell unavailable');
 await cache.put(url,html);
 await Promise.all(SHELL.slice(1).map(path=>cache.add(new Request(scoped(path),{cache:'reload'})).catch(()=>{})))
})()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('message',e=>{
 if(e.data==='skip')self.skipWaiting();
 else if(e.data==='ver'&&e.ports?.[0]){
  const p=e.ports[0];
  e.waitUntil(fetch(scoped('index.html'),{cache:'no-store'}).then(r=>r.ok?r.text():'')
   .then(t=>p.postMessage(t.match(/\bconst BUILD='(\d+(?:\.\d+)*)'/)?.[1]||'')).catch(()=>p.postMessage('')))
 }
});
self.addEventListener('fetch',event=>{
 const r=event.request,u=new URL(r.url);
 // Explicit update probes must see the actual network response, including failures.
 if(r.method!=='GET'||u.origin!==location.origin||r.cache==='no-store'&&r.mode!=='navigate')return;
 u.search='';u.hash='';
 const path=isIndex(u.href)?'index.html':SHELL.find(name=>scoped(name)===u.href);
 if(!path)return;
 event.respondWith((async()=>{
  const key=scoped(path);
  const cache=await caches.open(CACHE).catch(()=>null);
  const offline=async()=>cache&&await cache.match(key).catch(()=>null);
  let response;
  try{response=await fetch(r,{cache:'no-cache'})}
  catch(e){const saved=await offline();if(saved)return saved;throw e}
  if(response.status>=500||response.status===408)return await offline()||response;
  // Do not turn authorization errors or interstitials into a cached app response.
  if(cache&&response.status===200){
   const ok=path==='index.html'?await validIndex(response).catch(()=>false):!response.redirected;
   if(ok)await cache.put(key,response.clone()).catch(()=>{})
  }
  return response
 })())
});
