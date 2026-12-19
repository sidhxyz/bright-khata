/* Bright Khata service worker. This file never needs a version bump.
   It always asks the network for the latest copy (revalidated, so a new deploy shows up at once) and keeps the last
   good copy only as an offline fallback. The app itself checks BUILD in index.html and reloads itself when a new one is live. */
const CACHE='bk-offline-v2',SHELL=['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>Promise.all(SHELL.map(u=>c.add(new Request(u,{cache:'reload'})).catch(()=>{})))))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('message',e=>{
  if(e.data==='skip')self.skipWaiting();
  else if(e.data==='ver'&&e.ports&&e.ports[0]){const p=e.ports[0];fetch('index.html',{cache:'no-store'}).then(r=>r.text()).then(t=>{const m=t.match(/\bBUILD='([\d.]+)'/);p.postMessage(m?m[1]:'')}).catch(()=>p.postMessage(''))}
});
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==location.origin)return;            /* never touch the Worker API or the PDF library */
  const shell=SHELL.find(path=>new URL(path,self.registration.scope).pathname===u.pathname);
  if(!shell)return;
  const key=shell==='./'?'index.html':shell;
  e.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    try{
      const response=await fetch(r,{cache:'no-cache'});
      if(response.ok&&!response.redirected)await cache.put(key,response.clone()).catch(()=>{});
      return response;
    }catch(error){
      const fallback=await cache.match(key);
      if(fallback)return fallback;
      throw error;
    }
  })());
});
