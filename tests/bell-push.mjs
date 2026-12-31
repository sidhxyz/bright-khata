// Offline integration: real Worker, SQLite transactions, generated Web Push keys.
// Capture the standards-based HTTP request in memory. No provider or live DB.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {db,env,read} from './sqlite-fixture.mjs';
const deferred=[],http=[],payloads=[],queued=[];
globalThis.defer=p=>deferred.push(p);
globalThis.capture=(s,p)=>payloads.push({sid:s.id,uid:s.uid,...p});
let status=201;
globalThis.fetch=async(url,options)=>{
 http.push({url,...options});
 if(!status)throw Error('offline');
 return status===302?Response.redirect('https://fixture.invalid/blocked',302):new Response(null,{status});
};
const code=read('worker.js').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=globalThis.defer;')
 .replace('if(!payload)return', 'if(payload)globalThis.capture(s,payload);if(!payload)return')
 +'\nexport {drainPush,hotp,b32d,bellTarget,fanoutPage}';
const {default:worker,Hub,drainPush,hotp,b32d,bellTarget,fanoutPage}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const flush=async()=>{while(deferred.length)await Promise.all(deferred.splice(0))};
const api=async(token,path,body={},expected=200)=>{
 const r=await worker.fetch(new Request('https://fixture.invalid/'+path,{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(body)}),env,{});
 const result=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(result));await flush();return result;
};
const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const raw=async key=>Buffer.from(await crypto.subtle.exportKey('raw',key)).toString('base64url');
env.VAPID_PUBLIC=await raw(pair.publicKey);
env.VAPID_PRIVATE=(await crypto.subtle.exportKey('jwk',pair.privateKey)).d;
env.HUB.get=()=>({fetch:async(url,opts)=>{if(url.endsWith('/retry'))queued.push(...JSON.parse(opts.body));return new Response('ok')}});
await worker.scheduled({},env,{});
const now=Date.now(),phone='9000000001';
db.exec(`INSERT INTO users(ph,name) VALUES('9000000000','A'),('9000000001','B'),('9000000002','C');
INSERT INTO parties(uid,ph,n) VALUES(1,'9000000001','Buyer'),(2,'9000000000','Shop & Co');`);
for(const [uid,token] of [[1,'a'],[2,'b'],[3,'c']])db.prepare("INSERT INTO sess(uid,h,at,seen) VALUES(?,?,?,?)").run(uid,createHash('sha256').update(token).digest('hex'),now,now);
const devices=[];
for(let i=0;i<3;i++){
 const keys=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
 const sub={endpoint:'https://fcm.googleapis.com/fixture'+i,keys:{p256dh:await raw(keys.publicKey),auth:Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url')}};
 devices.push({...await api(i===2?'c':'b','push/sub',{sub,details:i===1}),sub});
}
const insert=(kind,info=null)=>db.prepare("INSERT INTO notes(uid,kind,ph,name,amt,at,info) VALUES(2,?,'9000000000','Fixture',1250,?,?)").run(kind,now,info).lastInsertRowid;
const kinds=['pay','del','due','acdue','ldue','msg','edit','kmove','krok','krno','kdok','kdno','orok','orno','future'];
for(const kind of kinds){
 const id=insert(kind,kind==='edit'?'[["amt",1000,1250]]':null);
 const before=payloads.length;
 await Promise.all([drainPush(env),drainPush(env)]);
 const batch=payloads.slice(before).sort((a,b)=>a.sid-b.sid);
 assert.equal(batch.length,2,kind);
 assert.equal(batch[0].id,batch[1].id);
 assert(batch.every(x=>x.uid===2&&x.at===now&&x.ref==='n:'+id&&x.title==='Bright Khata'));
 assert(!batch[0].detail&&batch[1].detail);
 assert.equal(batch[1].detail,(await bellTarget(env.DB,2,'n:'+id)).body);
 if(kind==='pay')assert.match(batch[1].detail,/Shop & Co requests payment/);
}
assert(http.length===payloads.length&&http.every(x=>x.headers.TTL>0&&x.headers.TTL<=86400&&x.headers['Content-Encoding']==='aes128gcm'&&x.headers.Authorization.startsWith('vapid t=')&&!Buffer.from(x.body).includes('Shop & Co')));
console.log('14 stored kinds + future kind, per-device privacy, duplicate claims, VAPID and encrypted transport passed');
const start=payloads.length;
const ids=['due','ldue','acdue'].map(kind=>insert(kind));
assert.equal(await drainPush(env),true);
assert.equal(await drainPush(env),false);
assert.equal(payloads.length-start,6);
for(const id of ids)assert.deepEqual(payloads.slice(start).filter(x=>x.ref==='n:'+id).map(x=>x.sid).sort(),[1,2]);
await api('b','push/sub',{sub:{...devices[0].sub,keys:{...devices[0].sub.keys,auth:'invalid'}}},400);
console.log('Three simultaneous reminders across two devices and invalid subscription rejection passed');
const one=payloads[0];
assert.equal((await api('b','push/open',one)).note.id,1);
await api('c','push/open',{...one,binding:devices[2].binding},404);
await api('','push/open',one,401);
const before=payloads.length;
await api('b','sync');await api('b','sync');
assert.equal(payloads.length,before);
await api('a','entry',{note:'Purchase',lacc:0,phone,amt:1000,dir:'g',kh:'Example',operationId:'bell-test-entry-0001'});
// Concurrent sends can finish in either order. Only the second device opted into details.
const incoming=payloads.slice(before).sort((a,b)=>a.sid-b.sid);
assert.deepEqual(incoming.map(x=>[x.sid,x.uid,x.ref]),[[1,2,'t:1'],[2,2,'t:1']]);
assert.equal(incoming[0].detail,undefined);
assert.equal(incoming[1].detail,'You got ₹10.00 from Shop & Co · Example');
await api('a','khata/rename',{phone,from:'Example',to:'New'});
assert.equal(payloads.at(-1).ref,'r:1');
await api('a','khata/delete',{phone,khata:'Example'});
assert.equal(payloads.at(-1).ref,'k:1');
await api('a','entry/act',{id:1,act:'delete'});
assert.equal(payloads.at(-1).ref,'e:1');
const request=payloads.at(-1);
await api('b','push/open',request);
await api('b','entry/act',{id:1,act:'keep'});
await api('b','push/open',request,404);
db.prepare("INSERT INTO oldreq(a,b,at) VALUES('9000000001','9000000000',?)").run(now);
await drainPush(env);assert.equal(payloads.at(-1).ref,'o:1');
db.exec("INSERT INTO entries(a,b,amt,dir,d,st) VALUES('9000000000','9000000001',150,'g','2026-01-01','p')");
await drainPush(env);assert.equal(payloads.at(-1).ref,'e:2');
db.prepare("UPDATE entries SET st='a',ereq=? WHERE id=2").run(JSON.stringify({by:'9000000000',amt:200,d:'2026-01-02'}));
await drainPush(env);
assert(payloads.slice(-2).some(x=>x.detail?.includes('wants to change')));
env.ADMIN_TOTP='JBSWY3DPEHPK3PXP';
const {tok}=await api('','admin',{act:'login',key:env.ADMIN_KEY,code:await hotp(b32d(env.ADMIN_TOTP),Math.floor(Date.now()/30000))});
const offset=payloads.length;
const previousHub=env.HUB.get;
env.HUB.get=()=>({fetch:async()=>new Response(null,{status:503})});
await api('','admin',{act:'notice',tok,text:'Notice for customers',operationId:'fixture-announcement-01'});
const replay=await api('','admin',{act:'notice',tok,text:'Notice for customers',operationId:'fixture-announcement-01'});
assert(replay.replayed);
assert.equal(db.prepare("SELECT count(*) n FROM notes WHERE name='Notice for customers'").get().n,3);
env.HUB.get=previousHub;
assert.deepEqual(payloads.slice(offset).map(x=>x.uid).sort(),[2,2,3]);
assert(payloads.slice(offset).every(x=>x.ref.startsWith('n:')));
await api('b','admin',{act:'notice',text:'Not authorized'},401);
assert.equal(payloads.length,offset+3);
let updateJob;
env.HUB.get=()=>({fetch:async(url,opts)=>{
 if(url.endsWith('/fanout'))updateJob=JSON.parse(opts.body);
 return new Response('ok');
}});
await api('','admin',{act:'fuset',tok,text:'Install the latest release'});
env.HUB.get=previousHub;
await fanoutPage(env,updateJob);
assert.equal(payloads.slice(-3).find(x=>x.sid===2).detail,'Install the latest release');
console.log('Admin broadcast, isolation, ownership, sync, request transitions and action links passed');
// Direct actions have no persistent Bell row to resolve after the operation.
const actionDetails=async(path,data,expected)=>{
 const pos=payloads.length;
 await api('a',path,data);
 const rows=payloads.slice(pos).filter(x=>x.uid===2&&!x.ref).sort((a,b)=>a.sid-b.sid);
 assert.equal(rows.length,2);
 assert.equal(rows[0].detail,undefined);
 assert.match(rows[1].detail,expected);
};
await actionDetails('entry/khata',{id:1,mode:'copy',kh:'Savings',operationId:'copy-detail-test-01'},/A copied an entry of ₹10.00 to khata “Savings”/);
for(const act of ['erej','eacc']){
 db.prepare("UPDATE entries SET ereq=? WHERE id=2").run(JSON.stringify({by:phone,amt:250,d:'2026-01-03'}));
 await actionDetails('entry/act',{id:2,act},act==='eacc'?/accepted your change to ₹2.50/:/declined your change to ₹2.50/);
}
for(const act of ['keep','delete']){
 db.prepare('UPDATE entries SET del=? WHERE id=2').run(phone);
 await actionDetails('entry/act',{id:2,act,ok:1},act==='keep'?/kept the entry of ₹2.50/:/agreed to delete the entry of ₹2.50/);
}
console.log('Copy, edit decisions and deletion decisions retain the correct per-device details');
// Workers accepts manual or follow. Never forward the payload to another URL.
assert(http.length && http.every(r=>r.redirect==='manual'));
const startCalls=http.length,startRetries=queued.length;
status=302;
await api('c','push/test',{endpoint:devices[2].sub.endpoint},409);
assert.equal(http.length,startCalls+1);
assert.equal(queued.length,startRetries);
status=201;
assert.equal((await api('c','push/test',{endpoint:devices[2].sub.endpoint})).sent,1);
assert.equal(http.length,startCalls+2);
console.log('Worker manual redirects, rejected 302 and successful device test passed');
for(status of [0,429,503]){
 const id=insert('msg');await drainPush(env);
 assert.equal(queued.filter(x=>x.msg.ref==='n:'+id).length,2);
}
status=503;
await api('a','entry',{note:'Purchase',lacc:0,phone,amt:525,dir:'g',operationId:'bell-test-entry-0002'});
assert.equal(db.prepare('SELECT count(*) n FROM entries WHERE amt=525').get().n,1);
status=404;
await api('c','push/test',{},409);
assert.equal(db.prepare('SELECT count(*) n FROM push_subs WHERE uid=3').get().n,0);
status=410;insert('pay');await drainPush(env);
assert.equal(db.prepare('SELECT count(*) n FROM push_subs WHERE uid=2').get().n,0);
assert.equal(db.prepare('SELECT count(*) n FROM notes WHERE seen=1').get().n,0);
console.log('Offline, 429, 503, 410, successful financial save and unread isolation passed');

// Fresh registrations in synthetic D1. After enrolment only the server runs.
status=201;
for(const {sub} of devices.slice(0,2))await api('b','push/sub',{sub,background:true,persistent:true,details:true});
await api('c','push/sub',{sub:devices[2].sub,background:true,details:true});
const day=864e5,realNow=Date.now;
let clock=now;
Date.now=()=>clock;
const enqueue=()=>db.prepare("INSERT INTO notes(uid,kind,name,at) VALUES(2,'msg','private example',?)").run(clock).lastInsertRowid;
const tick=async()=>{await worker.scheduled({cron:'*/5 * * * *'},env,{});await flush()};
for(const days of [1,7,30,31,90,180,200,365]){
 clock=now+days*day;
 if(days===31){
  await api('b','push/key',{},401);
  db.prepare("INSERT INTO notes(uid,kind,name,at) VALUES(3,'msg','limited',?)").run(clock);
  await tick();
  assert.equal(payloads.at(-1).uid,3);
  assert.equal(payloads.at(-1).detail,undefined);
 }
 const id=enqueue(),index=http.length;
 await tick();await tick();
 assert.equal(http.length-index,2);
 const batch=payloads.slice(-2);
 assert(batch.every(p=>p.uid===2&&p.ref==='n:'+id&&p.at===clock));
 assert.equal(new Set(batch.map(p=>p.sid)).size,2);
 assert(batch.every(p=>p.detail==='private example'));
 assert(http.slice(index).every(r=>r.headers.TTL==='86400'));
}
assert.equal(db.prepare('SELECT COUNT(*) n FROM sess WHERE uid=2').get().n,0);
const longText='नमस्ते 🔔 "'.repeat(600);
db.prepare("INSERT INTO notes(uid,kind,name,at) VALUES(2,'msg',?,?)").run(longText,clock);
await tick();
for(const {uid,sid,...alert} of payloads.slice(-2)){
 assert(alert.detail.endsWith('…')&&longText.startsWith(alert.detail.slice(0,-1)));
 assert(Buffer.byteLength(JSON.stringify(alert))<=3800);
}
assert(http.slice(-2).every(x=>x.body.length<4096));
await api('b','push/open',payloads.at(-1),401);
// Verify session cleanup did not silently upgrade legacy users.
db.prepare("INSERT INTO notes(uid,kind,name,at) VALUES(3,'msg','legacy',?)").run(clock);
const prior=http.length;
await tick();
assert.equal(http.length,prior);
const stale=enqueue();
clock+=day+1;
await tick();assert.equal(http.length,prior);
db.exec('UPDATE users SET dis=1 WHERE id=2');
enqueue();await tick();assert.equal(http.length,prior);
db.exec('UPDATE users SET dis=0 WHERE id=2');
// Rotate while an event is pending. Lost swap response can be safely replayed.
const old=devices[0].sub,newSub={...old,endpoint:old.endpoint+'-renewed'};
const swap={old:old.endpoint,auth:old.keys.auth,sub:newSub,binding:devices[0].binding};
enqueue();
await api('','push/swap',{...swap,binding:devices[2].binding},409);
await api('','push/swap',swap);await api('','push/swap',swap);
await tick();
assert.equal(http.length,prior+2);
assert(http.slice(prior).some(x=>x.url===newSub.endpoint));
// Restart the retry object between attempts. No recipient/client calls.
const storage=new Map();
storage.put=storage.set.bind(storage);storage.list=()=>storage;
storage.getAlarm=()=>null;storage.setAlarm=()=>{};
const restart=()=>new Hub({storage},env);
env.HUB.get=()=>({fetch:(url,opts)=>restart().fetch(new Request(url,opts))});
status=503;
const retryId=enqueue();
await tick();
assert.equal(storage.size,2);
const firstAttempt=http.length;
clock+=60e3;
await restart().alarm();
assert.equal(http.length,firstAttempt+2);
clock+=119e3;await restart().alarm();assert.equal(http.length,firstAttempt+2);
status=201;clock+=1000;await restart().alarm();await restart().alarm();
assert.equal(storage.size,0);assert.equal(http.length,firstAttempt+4);
assert(http.slice(-2).every(r=>r.headers.TTL==='86220'));
assert.equal(new Set(payloads.filter(p=>p.ref==='n:'+retryId).map(p=>p.id)).size,1);
assert(!payloads.some(p=>p.ref==='n:'+stale));
const last=http.length;
enqueue();await api('b','logout',{},401);await tick();
assert.equal(http.length,last);
assert.equal(db.prepare('SELECT count(*) n FROM push_subs WHERE uid=2').get().n,0);
Date.now=realNow;
console.log('Day 1–365 dispatch, expired login, recovery cron, TTL, rotation, backoff, disabled user and expired logout passed');
db.close();
