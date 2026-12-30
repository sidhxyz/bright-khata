// Real handlers, isolated in-memory SQLite. Never connect to a hosted database.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {db,worker,env,read} from './sqlite-fixture.mjs';
import {fallback} from '../recovery/schema31.mjs';
globalThis.fetch=async()=>{throw Error('No network')};
const source=read('worker.js');
assert.throws(()=>fallback(source+' '),/exact worker/);
const bundled=fallback(source);
assert.ok(!bundled.includes("if(!m0||m0.v!==MIGV)"));
const moduleSource=bundled.replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};');
const load=async id=>import('data:text/javascript;base64,'+Buffer.from(moduleSource).toString('base64')+'#'+id);
const recovery=await load('first');
assert.equal(typeof recovery.Hub,'function');
const backup=recovery.default;
await worker.scheduled({},env,{});
db.exec(`INSERT INTO users(ph,name) VALUES('9000000000','Owner'),('9000000001','Peer');
 INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Savings','b',500000),(1,'Opening only','b',-500),(1,'Archive','b',0),(1,'History','b',0),(2,'Peer','b',100);
 INSERT INTO opening_dates VALUES(1,'2023-01-01');
 INSERT INTO lentries(uid,dir,amt,d,acc,note,expense) VALUES(1,'o',14000,'2024-01-02',1,'Lunch','Food'),(1,'i',100,'2024-01-02',4,'Interest','Interest');
 UPDATE lentries SET note='Lunch revised' WHERE id=1;
 INSERT INTO notes(uid,kind,at) VALUES(1,'msg',1);
 INSERT INTO pending_keys VALUES(1,'synthetic-only')`);
db.prepare("INSERT INTO khbin(a,b,k,at,n,ent) VALUES('9000000000','9000000001','Personal',?,1,?)")
 .run(Date.now(),JSON.stringify({v:3,lentries:[{uid:1,acc:3}]}));
db.prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)').run(createHash('sha256').update('fixture').digest('hex'),Date.now(),Date.now());
const post=async (app,path,b,status=200)=>{
 const r=await app.fetch(new Request('https://fixture.invalid/'+path,{method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(b)}),env,{});
 const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return data;
};
const snapshot=()=>Object.fromEntries(['laccts','opening_dates','lentries','entries','edit_log','khbin','notes','pending_keys','receipts','ledger_rollup'].map(t=>[t,db.prepare('SELECT * FROM '+t).all()]));
const once={dir:'i',amt:7,acc:0,note:'Synthetic',date:'2024-01-03',operationId:'fallback_test_12345'};
await post(worker,'ledger/add',once);
await post(worker,'sync',{rev:-1,pageSize:50,ledgerChanges:1,pendingRecovery:1});
const before=snapshot();
assert.equal(before.edit_log.length,1);
for(const app of [worker,backup,worker]){
 const legacy=await post(app,'sync',{rev:-1});
 const modern=await post(app,'sync',{rev:-1,pageSize:50,ledgerChanges:1,pendingRecovery:1});
 assert.equal(legacy.ledger.rows.length,3);
 assert.equal(modern.ledger.accts.find(a=>a.id===1).ob,500000);
 const row=modern.ledger.rows.find(e=>e.id===1);
 assert.equal(row.acc,1);assert.equal(row.amt,14000);assert.equal(row.expense,'Food');
 for(const id of [1,2,3,4,5])await post(app,'ledger/acc',{id,act:'del'},409);
 assert.equal((await post(app,'ledger/add',once)).replayed,true);
 await post(app,'ledger/edit',{id:1,amt:1,dir:'o',date:'2024-01-02',note:'Stale',acc:1},409);
 assert.deepEqual(snapshot(),before);
}
// Fresh isolate must stop before migration or repair on an incomplete or newer DB.
const roll=db.prepare("SELECT sql FROM sqlite_master WHERE name='roll_ins'").get().sql;
for(const [id,sql,undo] of [
 ['newer',"UPDATE meta SET v='32' WHERE k='mig'","UPDATE meta SET v='31' WHERE k='mig'"],
 ['partial',"DELETE FROM meta WHERE k='controls1'","INSERT INTO meta(k,v) VALUES('controls1','1')"],
 ['missing','DROP TRIGGER roll_ins',roll]
]){
 db.exec(sql);
 try{
  const count=db.prepare('SELECT total_changes() n').get().n;
  await assert.rejects((await load(id)).default.scheduled({},env,{}),/incompatible or incomplete/);
  assert.equal(db.prepare('SELECT total_changes() n').get().n,count);
  assert.deepEqual(snapshot(),before);
 }finally{db.exec(undo)}
}
console.log('Schema 31 primary → fallback → primary: ₹5,000 − ₹140 = ₹4,860 retained, receipts, tags, log, archive and notifications intact');
