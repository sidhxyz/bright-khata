/* Bright Khata push worker. Registered on its own scope (./__push/) so the app's existing sw.js is untouched. */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
// Suppress replays even after dismissal. Retain only bounded, short-lived IDs.
// IndexedDB read/write transactions serialize concurrent deliveries.
function claim(id,release=false){
 return new Promise((resolve,reject)=>{
  const o=indexedDB.open('bk-push',1);
  o.onupgradeneeded=()=>o.result.createObjectStore('kv');
  o.onerror=()=>reject(o.error);
  o.onsuccess=()=>{
   const db=o.result,t=db.transaction('kv','readwrite'),kv=t.objectStore('kv'),read=kv.get('recent');
   let won=false;
   read.onsuccess=()=>{
    const now=Date.now(),ids=(read.result||[]).filter(([k,exp])=>exp>now&&(!release||k!==id));
    if(!release&&!ids.some(([k])=>k===id)){won=true;ids.push([id,now+2*864e5])}
    if(won||release)kv.put(ids.slice(-1024),'recent');
   };
   t.oncomplete=()=>{db.close();resolve(won)};
   t.onabort=()=>{db.close();reject(t.error)};
  };
 });
}
self.addEventListener('push',e=>{
 e.waitUntil((async()=>{
  let d={};try{d=e.data?.json()||{}}catch{}
  const cfg=await store('readonly',s=>s.get('cfg')).catch(()=>null);
  if(!cfg||cfg.binding&&cfg.binding!==d.binding)return;
  const id=typeof d.id==='string'?d.id.slice(0,160):'';
  if(id&&!await claim(id).catch(()=>true))return;
  const root=self.registration.scope.replace(/__push\/$/,'');
  const icon=new URL('icon-192.png',root).href;
  const at=Number.isSafeInteger(d.at)?d.at:Date.now();
  const ref=/^[nrkoet]:[1-9]\d{0,15}$/.test(d.ref)?d.ref:'';
  const detail=cfg.details&&d.binding&&cfg.binding===d.binding&&typeof d.detail==='string'&&d.detail;
  const body=detail||(d.body==='Push alerts are working on this device.'?d.body:'Open Bright Khata to view an update.');
  try{
   await self.registration.showNotification('Bright Khata',{
    body,icon,badge:icon,timestamp:at,vibrate:[120,60,120],
    data:{ref,at,binding:d.binding},tag:id||undefined,renotify:false
   });
  }catch(error){
   if(id)await claim(id,true).catch(()=>{});
   throw error;
  }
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
    const alert=e.notification.data;
    if(mine){
      try{
        await mine.focus();
        if(alert)mine.postMessage({kind:'bk-alert',alert});
        return;
      }catch{}
    }
    await self.clients.openWindow(alert?root+'#bk-alert='+encodeURIComponent(JSON.stringify(alert)):root);
  })());
});
