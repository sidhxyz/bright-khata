/* Bright Khata push worker. Registered on its own scope (./__push/) so the app's existing sw.js is untouched. */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{}}catch(x){try{d={body:e.data.text()}}catch(y){}}
  e.waitUntil((async()=>{
    // Never display financial details, including messages queued by older servers.
    const cfg=await store('readonly',s=>s.get('cfg')).catch(()=>null);
    if(!cfg)return;
    await self.registration.showNotification('Bright Khata',{
    body:d.body==='Push alerts are working on this device.'?d.body:'Open Bright Khata to view an update.',
    icon:new URL('icon-192.png',self.registration.scope.replace(/__push\/$/,'')).href,
    badge:new URL('icon-192.png',self.registration.scope.replace(/__push\/$/,'')).href,
    data:{url:d.url||'./'},
    renotify:false,
    tag:d.id||undefined   // a retried copy replaces the first one instead of showing twice
    });
  })());
});
const store=(mode,fn)=>new Promise((res,rej)=>{const o=indexedDB.open('bk-push',1);o.onupgradeneeded=()=>o.result.createObjectStore('kv');o.onerror=()=>rej(o.error);
  o.onsuccess=()=>{const d=o.result,t=d.transaction('kv',mode),q=fn(t.objectStore('kv'));t.oncomplete=()=>{d.close();res(q.result)};t.onerror=()=>rej(t.error)}});
self.addEventListener('pushsubscriptionchange',e=>{   // the browser replaced or expired the subscription: get a new one and tell the server now
  e.waitUntil((async()=>{
    const c=await store('readonly',s=>s.get('cfg')).catch(()=>null);
    if(!c)return;   // Cleared on opt-out. Never renew a disabled subscription.
    let sub=e.newSubscription;
    if(!sub){
      let k=e.oldSubscription&&e.oldSubscription.options&&e.oldSubscription.options.applicationServerKey;
      if(!k&&c&&c.key)k=Uint8Array.from(atob(c.key.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((c.key.length+3)%4)),x=>x.charCodeAt(0));
      if(!k)return;
      sub=await self.registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:k});
    }
    const j=sub.toJSON(),r=await fetch(c.api+'/push/swap',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({old:c.ep,auth:c.auth,sub:j})});
    if(r.ok)await store('readwrite',s=>{
      const current=s.get('cfg');
      current.onsuccess=()=>{
        if(current.result?.ep===c.ep&&current.result.auth===c.auth)s.put({...c,ep:j.endpoint,auth:j.keys.auth},'cfg');
      };
      return current;
    });
  })().catch(()=>{}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  const root=self.registration.scope.replace(/__push\/$/,'');
  e.waitUntil((async()=>{
    const all=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const index=new URL('index.html',root).href;
    const mine=all.find(c=>{
      const url=new URL(c.url);
      url.search='';url.hash='';
      return url.href===root||url.href===index;
    });
    if(mine){try{await mine.focus();return}catch(x){}}
    await self.clients.openWindow(root);
  })());
});
