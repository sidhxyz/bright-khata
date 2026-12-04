/* Bright Khata service worker: makes the app installable and openable offline.
   Bump VERSION here AND BUILD in index.html together whenever you upload a new version.
   A new worker now waits until the user taps "Update" in the app (or closes every tab). */
const VERSION='1.1.1.11',SHELL=['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(VERSION).then(c=>c.addAll(SHELL)))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==VERSION).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('message',e=>{if(e.data==='skip')self.skipWaiting();else if(e.data==='ver'&&e.ports&&e.ports[0])e.ports[0].postMessage(VERSION)});
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==location.origin)return;            /* never touch the Worker API or the PDF library */
  if(r.mode==='navigate'){                                           /* page: network first, offline fallback */
    e.respondWith(fetch(r).then(res=>{const cp=res.clone();caches.open(VERSION).then(c=>c.put('index.html',cp));return res}).catch(()=>caches.match('index.html')));return}
  e.respondWith(caches.match(r).then(h=>h||fetch(r).then(res=>{const cp=res.clone();caches.open(VERSION).then(c=>c.put(r,cp));return res})));
});
