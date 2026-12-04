/* Bright Khata push worker. Registered on its own scope (./__push/) so the app's existing sw.js is untouched. */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{}}catch(x){try{d={body:e.data.text()}}catch(y){}}
  e.waitUntil(self.registration.showNotification(d.title||'Bright Khata',{
    body:d.body||'You have a new notification.',
    icon:new URL('icon-192.png',self.registration.scope.replace(/__push\/$/,'')).href,
    badge:new URL('icon-192.png',self.registration.scope.replace(/__push\/$/,'')).href,
    data:{url:d.url||'./'},
    renotify:false
  }));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  const root=self.registration.scope.replace(/__push\/$/,'');
  e.waitUntil((async()=>{
    const all=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const mine=all.find(c=>c.url.startsWith(root));
    if(mine){try{await mine.focus();return}catch(x){}}
    await self.clients.openWindow(root);
  })());
});
