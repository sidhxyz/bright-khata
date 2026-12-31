// Node 24. Synthetic in-memory SQLite only. No external calls.
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const db=new DatabaseSync(':memory:');
function prepare(sql){
 const bind=(...args)=>{
  const run=()=>{
   const values=[],query=sql.replace(/\?(\d+)/g,(_,i)=>{values.push(args[i-1]);return '?'});
   const stmt=db.prepare(query),params=values.length?values:args;
   if(stmt.columns().length)return {results:stmt.all(...params)};
   return {meta:stmt.run(...params),results:[]};
  };
  return {run,all:run,first:()=>run().results[0]};
 };
 return {...bind(),bind};
}
const env={ADMIN_KEY:'fixture-only',DB:{prepare,batch(statements){
 db.exec('BEGIN');
 try{const result=statements.map(s=>s.run());db.exec('COMMIT');return result}
 catch(e){db.exec('ROLLBACK');throw e}
}},HUB:{idFromName:String,get:()=>({fetch:async()=>{}})}};
const src=read('worker.js').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};');
const load=async src=>(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64')));
const realNow=Date.now;
let clock=Date.parse('2026-12-19T05:00:00Z');
Date.now=()=>clock;
globalThis.fetch=async()=>{throw Error('External requests prohibited')};
globalThis.delivered=[];
const {default:worker,hotp,b32d,fanoutPage}=await load(src.replace("async function pushOne(env,s,msg){","async function pushOne(env,s,msg){globalThis.delivered.push(s.uid);return 'ok';").replace('const g=await gVerify(env,b.cred);if(!g)',"const g=b.cred==='fixture'?{sub:'sample',email:'new@example.invalid'}:null;if(!g)")+'\nexport {hotp,b32d,fanoutPage}');
const post=async(path,body,ok=true)=>{
 const response=await worker.fetch(new Request('https://fixture.invalid/'+path,{
  method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(body)
 }),env,{});
 const data=await response.json();
 assert.equal(response.ok,ok,path+' '+JSON.stringify(data));assert(response.status<500);
 return data;
};
const rows=t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all();
const snapshot=()=>['users','entries','parties','lentries','laccts','ledgers','khbin'].map(rows);
try{
 const baseline=process.env.BASE_WORKER;
 const old=baseline?(await load(readFileSync(baseline,'utf8').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};'))).default:worker;
 await old.scheduled({},env,{});
 db.exec(`INSERT INTO users(ph,name) VALUES('9000000000','One'),('9000000001','Two');
 INSERT INTO ledgers(uid,ob) VALUES(1,12345),(2,-12);
 INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Bank','b',12),(2,'Loan','c',-500);
 INSERT INTO entries(a,b,amt,dir,d,st,kh) VALUES('9000000000','9000000002',101,'g','2024-02-29','a','Older');
 INSERT INTO lentries(uid,dir,amt,d,eid) VALUES(1,'o',101,'2024-02-29',1);`);
 const before=snapshot();
 if(prepare("SELECT v FROM meta WHERE k='mig'").first().v==='30'){
  // Version 31 invalidates both sync cursors and adds one nullable column.
  for(const user of before[0]){user.rev++;user.lv++}
  for(const row of before[3])row.expense=null;
 }
 await worker.scheduled({},env,{});
 assert.deepEqual(snapshot(),before);
 console.log('Historical rows unchanged',baseline?'from baseline':'on repeat initialization');
 prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)').bind(createHash('sha256').update('fixture').digest('hex'),clock,clock).run();
 const phone='9000000001',party={phone,name:'Two'};
 const first=await post('party',party);
 await post('entry',{note:'Purchase',lacc:0,phone,dir:'g',amt:10000});
 await post('party/delete',{id:first.id});
 const {id}=await post('party',party);
 await post('entry',{note:'Purchase',lacc:0,phone,dir:'g',amt:2500});
 await post('pay/request',{id,amount:12500},false);
 assert.equal((await post('pay/request',{id,amount:2500})).amount,2500);
 assert.equal(rows('notes').find(n=>n.kind==='pay').amt,2500);
 db.exec("DELETE FROM notes WHERE kind='pay'");
 assert.match((await post('pay/request',{id,amount:2500},false)).error,/hour/);
 clock+=3601000;
 await post('entry',{note:'Purchase',lacc:0,phone,dir:'g',amt:456,kh:'Store'});
 assert.equal((await post('pay/request',{id,amount:456,kh:'Store'})).amount,456);
 await post('ledger/transfer',{out:'Transfer',in:'Transfer',amt:123,from:0,to:1});
 const financial=snapshot();
 await post('ledger/acc',{act:'del',id:1},false);
 assert.deepEqual(snapshot(),financial);
 console.log('Cut history, payment scope, cooldown and transfer protection passed');
 db.exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<521)
 INSERT INTO users(ph,name) SELECT 9100000000+x,'Sample'||x FROM n;
 INSERT INTO laccts(uid,name,kind,ob,bday,dmode,dval) SELECT id,'Test','c',-2500,20,'days',60 FROM users WHERE id>2;
 INSERT INTO lentries(uid,dir,amt,d,due) VALUES(1,'o',51,'2026-11-01','2026-12-19')`);
 await worker.scheduled({},env,{});
 const count=k=>rows('notes').filter(n=>n.kind===k).length;
 assert.equal(count('acdue'),521);assert.equal(count('ldue'),1);
 db.exec("UPDATE laccts SET name='Renamed' WHERE id>2");
 const due=rows('lentries').at(-1);
 await post('ledger/edit',{expectedLv:(await post('sync')).lv,id:due.id,dir:'o',amt:51,date:due.d,due:due.due,note:'Edited',acc:0});
 await worker.scheduled({},env,{});
 assert.equal(count('acdue'),521);assert.equal(count('ldue'),1);
 console.log('521 card reminders, 60-day cycle and edit deduplication passed');
 env.ADMIN_TOTP='JBSWY3DPEHPK3PXP';
 const code=()=>hotp(b32d(env.ADMIN_TOTP),Math.floor((clock+=30000)/30000));
 const {tok}=await post('admin',{act:'login',key:env.ADMIN_KEY,code:await code()});
 const admin=(act,args={},ok=true)=>post('admin',{act,tok,...args},ok);
 db.exec("UPDATE users SET gonly=1,gre=1,tfon=1,tfs='p:fixture' WHERE id=2");
 const credential={phone,name:'Two',cred:'fixture'};
 await post('google/finish',credential,false);
 const renewal={phone,email:'new@example.invalid',confirmed:true,code:await code()};
 await admin('grenew',{...renewal,confirmed:false},false);
 await admin('grenew',renewal);
 assert.equal((await post('google/finish',credential)).tfa,1);
 await post('google/recovery',credential);
 await post('google/recovery',credential);
 const {tf}=await admin('list');assert.equal(tf.length,1);assert.equal(tf[0].verified,1);
 const reset={phone,id:tf[0].id,confirmed:true,code:renewal.code};
 await admin('tfoff',reset,false);
 assert.equal(rows('users')[1].tfon,1);
 await admin('tfoff',{...reset,code:await code()});
 assert.ok((await post('google/finish',credential)).token);
 assert.equal((await admin('list')).tf.length,0);
 console.log('Mock Google, expired relink, admin approval and replay checks passed');
 env.VAPID_PUBLIC=env.VAPID_PRIVATE='fixture';
 db.exec(`INSERT INTO sess(uid,h,at,seen) SELECT id,'fixture'||id,${clock},${clock} FROM users WHERE id>2;
 INSERT INTO push_subs(uid,ep,p,a,at) SELECT id,'fake'||id,'p','a',${clock} FROM users WHERE id>2`);
 const unbound={msg:{title:'test'},started:clock,id:'unbound'};
 await fanoutPage(env,unbound);
 assert.equal(delivered.length,0);
 db.exec(`INSERT INTO meta(k,v) SELECT 'ps:'||id,'fixture'||uid FROM push_subs WHERE ep LIKE 'fake%'`);
 const job={msg:{title:'test'},started:clock,id:'test'};
 for(let i=0;await fanoutPage(env,job);i++)assert(i<60);
 assert.equal(delivered.length,521);assert.equal(new Set(delivered).size,521);
const deviceKey=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const deviceKeys={p256dh:Buffer.from(await crypto.subtle.exportKey('raw',deviceKey.publicKey)).toString('base64url'),auth:Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url')};
 const endpoint='https://fcm.googleapis.com/fixture';
 await post('push/sub',{sub:{endpoint,keys:deviceKeys}});
 assert.equal((await post('push/test',{endpoint})).sent,1);
 await post('push/unsub',{endpoint});
 await post('push/test',{endpoint},false);
 console.log('Simulated 521 devices and unsubscribe passed');
}finally{db.close();Date.now=realNow}
