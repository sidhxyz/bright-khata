// No browser subscriptions, network, production records or real clocks.
import {db,env,read} from './sqlite-fixture.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const day=864e5,base=Date.parse('2026-12-19T05:00Z');
let now=base;
Date.now=()=>now;
globalThis.fetch=async()=>{throw Error('External calls disabled')};
globalThis.sent=[];
const pending=[];
globalThis.hold=p=>pending.push(p);
const src=read('worker.js').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=globalThis.hold;')
 .replace('async function pushOne(env,s,msg){',"async function pushOne(env,s,msg){sent.push([s.uid,msg.id]);return 'ok';")
 +'\nexport {devices,dueCheck,drainPush}';
const {default:worker,Hub,devices,dueCheck,drainPush}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
const post=async(token,path,body={},status=200)=>{
 const r=await worker.fetch(new Request('https://fixture.invalid/'+path,{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(body)}),env,{});
 assert.equal(r.status,status,path+' '+await r.text());
 while(pending.length)await Promise.all(pending.splice(0));
};
await worker.scheduled({},env,{});
env.VAPID_PUBLIC=env.VAPID_PRIVATE='fixture';
db.exec("INSERT INTO users(ph,name) VALUES ('9000000000','One'),('9000000001','Two')");
for(const [uid,token] of [[1,'one'],[2,'two']])db.prepare('INSERT INTO sess(uid,h,at,seen) VALUES(?,?,?,?)').run(uid,createHash('sha256').update(token).digest('hex'),now,now);
const deviceKey=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const deviceKeys={p256dh:Buffer.from(await crypto.subtle.exportKey('raw',deviceKey.publicKey)).toString('base64url'),auth:Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url')};
const sub=n=>({endpoint:'https://fcm.googleapis.com/fixture'+n,keys:deviceKeys});
const on=(token,n,background=true)=>post(token,'push/sub',{sub:sub(n),background});
const count=async uid=>(await devices(env.DB,'uid=?',[uid],5)).length;
await on('one',1);
await on('two',2,false);
await on('two',3);
const entry={note:'Purchase',lacc:0,operationId:'fixture-purchase-01',phone:'9000000001',dir:'g',amt:234,date:'2026-12-19',due:'2026-12-19'};
await post('one','entry',entry);
await post('one','entry',entry);
assert.deepEqual(sent.map(x=>x[0]),[2,2]);
assert.equal(new Set(sent.map(x=>x[1])).size,1);
const notes=()=>db.prepare("SELECT uid,amt,name,info FROM notes WHERE kind='due' ORDER BY uid").all();
db.exec("CREATE TRIGGER fail_note BEFORE INSERT ON notes WHEN NEW.uid=2 BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
await assert.rejects(dueCheck(env,env.DB,null),/fixture failure/);
assert.equal(notes().length,0);
assert.equal(db.prepare('SELECT count(*) n FROM dstage').get().n,0);
db.exec('DROP TRIGGER fail_note');
// Simulate unavailable push transport at commit. Resume with keys restored.
env.VAPID_PUBLIC='';
await Promise.all([dueCheck(env,env.DB,null),dueCheck(env,env.DB,'9000000000')]);
assert.deepEqual(notes().map(x=>[x.uid,x.amt,x.name,JSON.parse(x.info).s]),[[1,234,'get','d0'],[2,234,'give','d0']]);
const jobs=()=>db.prepare("SELECT k,v FROM meta WHERE k GLOB 'pq:*'").all();
assert.equal(jobs().length,3);
env.VAPID_PUBLIC='fixture';
now+=100;
await on('one',1);
await post('two','push/unsub',{endpoint:sub(2).endpoint});
await Promise.all([drainPush(env),drainPush(env)]);
assert.equal(jobs().length,0);
assert.deepEqual(sent.slice(2).map(x=>x[0]).sort(),[1,2]);
await on('two',2,false);
const party=db.prepare("SELECT id FROM parties WHERE uid=1 AND ph='9000000001'").get();
await post('one','pay/request',{id:party.id,amount:234});
assert.deepEqual(sent.slice(4).map(x=>x[0]),[2,2]);
await on('two',1);
assert.equal(await count(1),0);
await on('one',4);
assert.equal(await count(2),3);
// Repeated retry jobs collapse and stale registrations cannot reach a new owner.
{
const storage=new Map();
storage.put=storage.set.bind(storage);
storage.list=()=>storage;
storage.getAlarm=()=>null;
storage.setAlarm=()=>{};
const hub=new Hub({storage},env);
const device=(await devices(env.DB,'uid=?',[2],1))[0];
const retry=()=>hub.fetch(new Request('https://fixture.invalid/retry',{method:'POST',body:JSON.stringify([
 {sid:device.id,uid:2,registered:device.at,msg:{id:'retry-id'}}
])}));
const initial=sent.length;
await retry();await retry();
assert.equal(storage.size,1);
now+=60001;await hub.alarm();
assert.equal(sent.length,initial+1);
assert.equal(storage.size,0);
await retry();await on('one',Number(device.ep.slice(-1)));
now+=60001;await hub.alarm();
assert.equal(sent.length,initial+1);
await on('two',Number(device.ep.slice(-1)));
}
now=base+day;
await dueCheck(env,env.DB,null);await dueCheck(env,env.DB,null);
assert.equal(notes().filter(x=>JSON.parse(x.info).s==='od').length,2);
db.exec("INSERT INTO lentries(uid,dir,amt,d,due) VALUES(1,'o',51,'2026-11-01','2026-12-19')");
await worker.scheduled({},env,{});
await worker.scheduled({},env,{});
assert.equal(db.prepare("SELECT COUNT(*) n FROM notes WHERE kind='ldue'").get().n,1);
assert.equal(jobs().length,0);
now=base+31*day;
assert.equal(await count(1),1);
assert.equal(await count(2),2);
await post('one','push/key',{},401);
assert.equal(await count(1),1); // Device lease remains valid despite login expiry.
now=base+61*day;
assert.equal(await count(1),0);
assert.equal(await count(2),0);
db.prepare('UPDATE sess SET seen=? WHERE uid=2').run(now);
await post('two','logout');
assert.equal(await count(2),0);
assert.equal(db.prepare('SELECT count(*) n FROM push_subs WHERE uid=2').get().n,0);
const listeners={},display=[];
let cfg={};
const self={addEventListener:(k,f)=>listeners[k]=f,registration:{scope:'https://fixture.invalid/__push/',showNotification:(...args)=>display.push(args)}};
vm.runInNewContext(read('push-sw.js').replace(/const store=.*?self.addEventListener\('pushsubscriptionchange'/s,"const store=async()=>config();self.addEventListener('pushsubscriptionchange'"),{self,URL,Date,config:()=>cfg});
const push=()=>new Promise(resolve=>listeners.push({waitUntil:resolve,data:{json:()=>({title:'Private',body:'₹500',id:'stable'})}}));
// The configuration read works, but the delivery claim store is unavailable.
await Promise.all(Array.from({length:32},push));cfg=null;await push();
assert.equal(display.length,1);
assert.equal(display[0][1].tag,'stable');
assert(!/Private|500/.test(JSON.stringify(display)));
cfg={};
const retry=()=>new Promise(resolve=>listeners.push({waitUntil:resolve,data:{json:()=>({id:'retry'})}}));
const show=self.registration.showNotification;
self.registration.showNotification=async()=>{throw Error('notification interrupted')};
await assert.rejects(retry(),/interrupted/);
self.registration.showNotification=show;
await Promise.all([retry(),retry()]);
assert.equal(display.length,2);
console.log('Background consent, expiry, switching, logout, replay, atomic reminders, concurrent recovery and lock-screen masking passed');
db.close();

// Browser-side lifecycle with a synthetic existing endpoint. No Web Push API calls.
const html=read('index.html'),storage=new Map(),requests=[];
const subscription={endpoint:'fixture',toJSON:()=>({endpoint:'fixture',keys:{auth:'fixture'}}),
 unsubscribe:async()=>{requests.push('unsubscribed');return true}};
const reg={active:{scriptURL:'https://fixture.invalid/push-sw.js?rev=details-1',state:'activated'},pushManager:{getSubscription:async()=>subscription},getNotifications:async()=>[]};
const owner={token:'first'};
storage.set('bk_a',JSON.stringify(owner));
const client=vm.createContext({A:owner,window:{PushManager:{},Notification:{}},Notification:{permission:'granted'},
 localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
 navigator:{serviceWorker:{register:async()=>reg,getRegistration:async()=>reg}},
 document:{addEventListener(){}},addEventListener(){},URL,location:{href:'https://fixture.invalid/'},API:'/api',
 api:async(path,data)=>{requests.push([path,data.background,data.details,data.persistent]);return {key:'fixture',binding:'bound'}},$:()=>null});
vm.runInContext(html.slice(html.indexOf('const PSUP='),html.indexOf('/* Profile push section'))+'\nlet savedCfg;pSave=async v=>v===undefined?savedCfg:(savedCfg=v);',client);
await vm.runInContext('pKeep()',client);
assert.equal(requests.length,0);
assert.equal(html.split('Full alerts can show names and amounts on your lock screen indefinitely').length-1,3);
assert.equal(html.split('await pSubR(owner,true)').length-1,2);
// An existing limited grant must never upgrade on an automatic refresh.
await vm.runInContext('pSubR(A)',client);
assert.deepEqual(requests.at(-1),['/push/sub',true,true,false]);
await vm.runInContext('Promise.all([pKeep(),pKeep()])',client);
assert.equal(requests.length,2);
storage.set('bk_detail','0');
await vm.runInContext('pKeep()',client);
assert.deepEqual(requests.at(-1),['/push/sub',true,true,false]);
assert.equal(requests.length,4);
assert.equal(storage.get('bk_detail'),'1');
await vm.runInContext('pSubR(A,true)',client);
assert.equal(storage.get('bk_long'),'ongoing');
storage.delete('bk_pt');
await vm.runInContext('pKeep()',client);
assert.deepEqual(requests.at(-1),['/push/sub',true,true,true]);
// A fresh local timestamp cannot hide an outdated push worker or stale IndexedDB.
const n=requests.length;
await vm.runInContext('savedCfg.details=false;pKeep()',client);
assert.equal(requests.length,n+2);
assert.equal(await vm.runInContext('savedCfg.details',client),true);
reg.active.scriptURL='https://fixture.invalid/push-sw.js';
await assert.rejects(vm.runInContext('pReg()',client),/update pending/);
client.navigator.serviceWorker.register=async url=>{reg.active.scriptURL=url;return reg};
await vm.runInContext('pKeep()',client);
assert.equal(requests.length,n+4);
assert.equal(reg.active.scriptURL,'https://fixture.invalid/push-sw.js?rev=details-1');
await vm.runInContext('pForget(); A=null; pTail',client);
assert.equal(requests.at(-1),'unsubscribed');
assert(!storage.has('bk_long')&&!storage.has('bk_push'));
await assert.rejects(vm.runInContext('pSubR(null)',client),/Session changed/);
console.log('Browser consent, refresh, logout cleanup and stale session guards passed');
