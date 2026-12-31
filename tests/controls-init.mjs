// Run only inside the SQLite fixture. Inject a failure after real DDL has executed.
import {db,env,worker,read} from './sqlite-fixture.mjs';
import assert from 'node:assert/strict';
globalThis.fetch=async()=>{throw Error('no network')};
const source=read('worker.js').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};');
const load=async(src,id)=>(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64')+'#'+id)).default;
const parent=await load(source.slice(0,source.indexOf(" if(!mf('controls1'))"))+source.slice(source.indexOf(' // Install separately from financial migrations.')),1);
await parent.scheduled({},env,{});
db.exec("INSERT INTO users(ph,name) VALUES('9000000000','A');INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Bank','b',60000);INSERT INTO lentries(uid,dir,amt,d,acc,note,expense) VALUES(1,'o',4321,'2024-02-29',1,NULL,'Food'),(1,'i',101,'2099-03-04',1,'Future',NULL)");
const rows=()=>db.prepare('SELECT * FROM lentries ORDER BY id').all(),before=rows();
const flag=k=>db.prepare('SELECT v FROM meta WHERE k=?').get(k)?.v;
const objects=()=>db.prepare("SELECT name FROM sqlite_master").all().map(x=>x.name);
assert.equal(flag('mig'),'31');
for(const [needle,flagName,table] of [['capture_lentries','controls1','edit_log'],['clean_pending','pending1','pending_keys'],['roll_ins','roll1','ledger_rollup'],['ledger_seek','pages1','ledger_seek']]){
 const wrapped={...env,DB:{...env.DB,prepare(sql){
  if(sql.includes(needle))return {run(){throw Error('interrupt '+needle)}};
  return env.DB.prepare(sql)
 }}};
 await assert.rejects(worker.scheduled({},wrapped,{}),/interrupt/);
 assert.equal(flag(flagName),undefined);
 assert.ok(!objects().includes(table));
 assert.deepEqual(rows(),before);
}
await worker.scheduled({},env,{});
for(const name of ['controls1','pending1','roll1','pages1'])assert.equal(flag(name),'1');
for(const name of ['ledger_changes','opening_dates','upi_hidden','edit_actor','edit_log','edit_owner','capture_entries','capture_lentries','changes_INSERT','changes_UPDATE','changes_DELETE','clean_owner','clean_open','pending_keys','clean_pending'])assert.ok(objects().includes(name),name);
await (await load(source,2)).scheduled({},env,{});
assert.deepEqual(rows(),before);
assert.equal(flag('mig'),'31');
assert.equal(db.prepare('select count(*) n from edit_log').get().n,0);
console.log('DDL interruptions, restart, schema and preservation passed');
