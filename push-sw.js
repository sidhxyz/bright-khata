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
// Serialize bursts even when IndexedDB reads work but claim writes fail
// (for example quota exhaustion). Keep only opaque IDs, never payloads.
const localClaims=new Map();
async function reserveDelivery(id){
 const now=Date.now();
 if(localClaims.get(id)>now)return false;
 localClaims.set(id,now+2*864e5);
 if(localClaims.size>1024)localClaims.delete(localClaims.keys().next().value);
 try{return await claim(id)}catch{return true}
}
self.addEventListener('push',e=>{
 e.waitUntil((async()=>{
  let d={};try{d=e.data?.json()||{}}catch{}
  const config=()=>store('readonly',s=>s.get('cfg')).catch(()=>null);
  const start=await config();
  if(!start||start.binding&&start.binding!==d.binding)return;
  const id=typeof d.id==='string'&&d.id?d.id.slice(0,160):'';
  if(id&&!await reserveDelivery(id))return;
  // A queued notification must obey logout and privacy changes during the claim.
  const cfg=await config();
  if(!cfg||cfg.binding!==start.binding){
   if(id){await claim(id,true).catch(()=>{});localClaims.delete(id)}
   return;
  }
  const root=self.registration.scope.replace(/__push\/$/,'');
  const icon=new URL('icon-192.png',root).href;
  const at=Number.isSafeInteger(d.at)?d.at:Date.now();
  const ref=/^[nrkoet]:[1-9]\d{0,15}$/.test(d.ref)?d.ref:'';
  const detail=(cfg.details||cfg.privacy==='name')&&d.binding&&cfg.binding===d.binding&&typeof d.detail==='string'&&d.detail;
  const visible=cfg.privacy==='name'?(detail&&typeof d.sender==='string'?d.sender:null)
   :cfg.privacy===undefined||cfg.privacy==='full'?detail:null;
  const body=visible||(d.body==='Push alerts are working on this device.'?d.body:'Open Bright Khata to view an update.');
  try{
   await self.registration.showNotification('Bright Khata',{
    body,icon,badge:icon,timestamp:at,vibrate:[120,60,120],
    data:{ref,at,binding:d.binding},tag:id||undefined,renotify:false
   });
  }catch(error){
   if(id){await claim(id,true).catch(()=>{});localClaims.delete(id)}
   throw error;
  }
 })());
});
const store=(mode,fn)=>new Promise((res,rej)=>{const o=indexedDB.open('bk-push',1);o.onupgradeneeded=()=>o.result.createObjectStore('kv');o.onerror=()=>rej(o.error);
  o.onsuccess=()=>{const d=o.result,t=d.transaction('kv',mode),q=fn(t.objectStore('kv'));t.oncomplete=()=>{d.close();res(q.result)};t.onerror=()=>rej(t.error)}});
// A browser can replace its endpoint while offline. On a later sync use the
// current subscription and re-read the device grant, never a saved login token.
const renewalTag='bk-push-renew';
async function renewPush(event){
 const c=await store('readonly',s=>s.get('cfg'));
 if(!c||Notification.permission!=='granted')return;
 const manager=self.registration.pushManager;
 let sub=event?.newSubscription||await manager.getSubscription();
 if(!sub){
  let key=event?.oldSubscription?.options?.applicationServerKey;
  if(!key&&c.key)key=Uint8Array.from(atob(c.key.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((c.key.length+3)%4)),x=>x.charCodeAt(0));
  if(!key)return;
  sub=await manager.subscribe({userVisibleOnly:true,applicationServerKey:key});
 }
 const j=sub.toJSON();
 const r=await fetch(c.api+'/push/swap',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({old:c.ep,auth:c.auth,sub:j,binding:c.binding})});
 if(!r.ok){
  if(r.status===408||r.status===429||r.status>=500)throw Error('Push renewal deferred');
  return;
 }
 await store('readwrite',s=>{
  const current=s.get('cfg');
  current.onsuccess=()=>{
   const v=current.result;
   if(v?.ep===c.ep&&v.auth===c.auth&&v.binding===c.binding)s.put({...v,ep:j.endpoint,auth:j.keys.auth},'cfg');
  };
  return current;
 });
}
self.addEventListener('pushsubscriptionchange',e=>{
 e.waitUntil(renewPush(e).catch(async()=>{
  if(self.registration.sync)await self.registration.sync.register(renewalTag);
 }));
});
self.addEventListener('sync',e=>{
 if(e.tag===renewalTag)e.waitUntil(renewPush());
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
