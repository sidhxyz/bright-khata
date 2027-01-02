// Synthetic only. No external bindings or real accounts.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {db,env,worker,post,read} from './sqlite-fixture.mjs';
globalThis.fetch=async()=>{throw Error('No network')};
await worker.scheduled({},env,{});
const {tok}=await post('admin',{act:'login',key:env.ADMIN_KEY});
const sample='synthetic@example.invalid 9111111111 note fixture@upi';
const admin=(act,params={})=>post('admin',{act,tok,...params});
await admin('fuset',{text:sample});
assert.equal(db.prepare("SELECT info FROM logs WHERE kind='fu_set'").get().info,null);
db.prepare("INSERT INTO logs(at,who,kind,ph,info) VALUES(0,'user','google_change',?,?)").run('9000000001',sample);
const {rows}=await admin('logs',{who:'user',phone:'9000000001'});
assert.equal(rows.length,1);
assert.equal(rows[0].ph,'******0001');
assert.equal(rows[0].info,null);
assert.equal((await admin('logs',{who:'user',phone:'9000000002'})).rows.length,0);

// Exercise the helper with a failing asynchronous binding and delayed persistence.
const src=read('worker.js').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};');
const {lg}=await import('data:text/javascript;base64,'+Buffer.from(src+'\nexport {lg};').toString('base64'));
let finish;
const pending=new Promise(resolve=>{finish=resolve});
const fake=run=>({prepare:()=>({bind:()=>({run})})});
let done=false;
const critical=lg(fake(()=>pending),'admin','reset').then(()=>{done=true});
await new Promise(resolve=>setImmediate(resolve));
assert.equal(done,false);
finish({meta:{changes:1}});
await critical;
const warnings=[],original=console.error;
try{
 console.error=(...args)=>warnings.push(args);
 let attempts=0;
 const failed=fake(async()=>{attempts++;throw Error(sample)});
 for(let i=0;i<10;i++)await lg(failed,'admin','reset');
 await lg(failed,'user','entry');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(attempts,11);
 assert.deepEqual(warnings,[['Audit storage unavailable','insert']]);
 // The real handler must preserve the posting and receipt even if logs fail.
 const now=Date.now(),phone='9000000002',date='2025-01-10';
 db.exec(`INSERT INTO users(ph,name) VALUES('9000000001','A'),('9000000002','B');
 INSERT INTO parties(uid,ph) VALUES(1,'9000000002');
 INSERT INTO laccts(uid,name,kind,ob,isdef) VALUES(1,'Bank','b',500000,1),(2,'Bank','b',0,1)`);
 db.prepare('INSERT INTO sess(uid,h,at,seen) VALUES(1,?,?,?)').run(createHash('sha256').update('fixture').digest('hex'),now,now);
 const prepare=env.DB.prepare;
 let failures=0;
 env.DB.prepare=sql=>{
  if(sql.startsWith('INSERT INTO logs')){failures++;throw Error(sample)}
  return prepare(sql)
 };
 const payment={note:sample,dir:'i',amt:7512,acc:1,date,operationId:'synthetic-audit-income'};
 await post('ledger/add',payment);
 const copy={note:sample,sourceId:1,phone,dir:'r',amt:7512,date,operationId:'synthetic-audit-copy'};
 await post('entry/copy',copy);
 await post('entry/copy',copy);
 assert.equal(failures,1);
 assert.equal(db.prepare('SELECT count(*) n FROM entries').get().n,1);
 assert.equal(db.prepare('SELECT count(*) n FROM receipts WHERE uid=1 AND op=?').get(copy.operationId).n,1);
 assert.equal(db.prepare('SELECT sum(amt) n FROM lentries WHERE uid=2').get().n,7512);
 assert.ok(!JSON.stringify(warnings).includes(sample));
 env.DB.prepare=prepare;
 const req=new Request('https://fixture.invalid/private-route',{method:'POST',body:'{}'});
 const response=await worker.fetch(req,{...env,get DB(){throw Error(sample)}},{});
 assert.equal(response.status,500);
 assert.deepEqual(warnings.at(-1),['Worker request failed']);
 assert.ok(!(await response.text()).includes(sample));
}finally{console.error=original}
console.log('Audit lookup, redaction, critical wait, bounded failure and exception handling passed');
