// Run with Node 24: node tests/phase-one.mjs. No network or live accounts.
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readFileSync,mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const html=read('index.html');
for(const [,js] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(js);
const parse=vm.runInNewContext('('+html.slice(html.indexOf('function readAmount'),html.indexOf('const fmt=p=>'))+')');
for(const [raw,value] of [['.01',1],['0',0],['1,23,456.78',12345678],['123,456.7',12345670],['999999999.99',99999999999]])
 assert.equal(parse(raw),value);
for(const raw of ['','1,50','100abc','12.34.56','1.005','-1','1e3','1000000000']) assert(Number.isNaN(parse(raw)));
const wa=html.match(/ wa\(\)\{.*?\},\n/)[0];
for(const b of [-5025,0,5025]){
 let text;
 vm.runInNewContext('({'+wa+'}).wa()',{
  V:{pid:1},lk:()=>({ph:'9000000000'}),bal:()=>b,myU:()=>'',nm:()=>'Party',
  fmt:p=>'₹'+Math.abs(p)/100,open:u=>{text=decodeURIComponent(u)}
 });
 assert(text.includes(b<0?'I owe you ₹50.25':b?'₹50.25 is pending':'Our khata is settled.'));
}

// D1-style adapter backed by SQLite, including rollback on failed batches.
const db=new DatabaseSync(':memory:');
function prepare(sql){
 return {bind(...args){
  const run=()=>{
   const values=[];
   const query=sql.replace(/\?(\d+)/g,(_,i)=>{values.push(args[i-1]);return '?'});
   const stmt=db.prepare(query),params=values.length?values:args;
   if(stmt.columns().length)return {results:stmt.all(...params)};
   return {meta:stmt.run(...params),results:[]};
  };
  return {run,all:run,first:()=>run().results[0]};
 },run(){return this.bind().run()},all(){return this.bind().all()},first(){return this.bind().first()}};
}
const env={DB:{prepare,batch(statements){
 db.exec('BEGIN');
 try{const result=statements.map(s=>s.run());db.exec('COMMIT');return result}
 catch(e){db.exec('ROLLBACK');throw e}
}},HUB:{idFromName:String,get:()=>({fetch:async()=>{}})}};
const src=read('worker.js').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};');
const load=async id=>(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64')+'#'+id)).default;
try{
 const worker=await load(1);
 await worker.scheduled({},env,{});
 assert.equal(prepare("SELECT v FROM meta WHERE k='mig'").first().v,'31');
 db.exec("INSERT INTO users(ph,name) VALUES('9000000000','Sample')");
 const now=Date.now();
 prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)').bind(createHash('sha256').update('fixture').digest('hex'),now,now).run();
 const post=async(path,body={},ok=true)=>{
  const response=await worker.fetch(new Request('https://fixture.invalid/'+path,{
   method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(body)
  }),env,{});
  const data=await response.json();
  assert.equal(response.ok,ok,path+' '+JSON.stringify(data));
  assert(response.status<500);
  return data;
 };
 await post('ledger/acc',{act:'add',name:'Bank',kind:'b',amt:0});
 // Malformed billing settings must leave existing accounts untouched.
 const beforeScheduleTests=db.prepare('SELECT * FROM laccts ORDER BY id').all();
 for(const invalid of [
  {dval:'zz'},{dval:'4w'},{dval:''},{dval:3.5},{dval:-1},{dval:61},
  {dmode:'date',dval:0},{dmode:'date',dval:32},{dmode:'other'},
  {bday:32},{bday:'3x'},{bday:-1}
 ]){
  await post('ledger/acc',{act:'edit',id:1,name:'Invalid',kind:'c',amt:0,bday:1,dmode:'days',dval:20,...invalid},false);
 }
 assert.deepEqual(db.prepare('SELECT * FROM laccts ORDER BY id').all(),beforeScheduleTests);
 for(const amt of [1.1,null,'123',0,-1,1e11])await post('ledger/add',{note:'Posting',amt},false);
 await post('ledger/add',{note:'Posting',amt:123,dir:'i'});
 await post('ledger/edit',{note:'Posting',expectedLv:(await post('sync')).lv,id:1,amt:234,dir:'o'});
 assert.equal(prepare('SELECT amt FROM lentries').first().amt,234);
 await post('ledger/del',{id:1});
 await post('ledger/transfer',{out:'Transfer',in:'Transfer',from:0,to:1,amt:10000});
 const rows=()=>db.prepare('SELECT * FROM lentries ORDER BY id').all();
 const [a,z]=(await post('sync')).ledger.rows;
 assert(a.transfer_id&&a.transfer_id===z.transfer_id);
 const edit={note:'Transfer',expectedLv:(await post('sync')).lv,id:a.id,amt:999,dir:'o',date:'2026-02-01',acc:0};
 await post('ledger/edit',edit,false);
 await post('ledger/del',{id:a.id},false);
 edit.transfer_id=a.transfer_id;
 await post('ledger/edit',{note:'Posting',...edit,acc:1},false);
 await post('ledger/edit',{note:'Posting',...edit,dir:'i'},false);
 await post('ledger/edit',edit);
 assert.deepEqual(rows().map(e=>[e.amt,e.d,e.dir]),[[999,edit.date,'o'],[999,edit.date,'i']]);
 const opposite={...edit,expectedLv:(await post('sync')).lv,id:z.id,acc:1,dir:'i',due:'2026-02-02'};
 await post('ledger/edit',opposite);
 edit.expectedLv=(await post('sync')).lv;
 const unchanged=rows();
 await post('ledger/edit',{note:'Posting',...edit,date:'2026-02-03',amt:200},false);
 assert.deepEqual(rows(),unchanged);
 await post('ledger/edit',{note:'Posting',...edit,date:opposite.due});
 assert(rows().every(row=>row.d===opposite.due));
 await post('ledger/del',edit,false); // stale paired delete
 assert.equal(rows().length,2);
 await post('ledger/del',{...edit,expectedLv:(await post('sync')).lv});
 assert.equal(rows().length,0);
 await post('ledger/add',{note:'Posting',amt:123,dir:'i',date:'2024-01-01',due:'2024-01-02'});
 await worker.scheduled({},env,{});
 await worker.scheduled({},env,{});
 assert.deepEqual(db.prepare("SELECT amt FROM notes WHERE kind='ldue'").all().map(n=>n.amt),[123]);
 await post('ledger/del',{id:rows()[0].id});
 // Unlinked transfer rows cannot be edited or deleted, including by older clients.
 db.exec("INSERT INTO lentries(uid,dir,amt,d,acc,cat) VALUES(1,'o',1000,'2024-04-01',0,'Transfer'),(1,'i',1000,'2024-04-01',1,'Transfer'),(1,'i',1000,'2024-04-01',1,'Transfer')");
 const [out,first,second]=rows();
 const pair={id:out.id,other:second.id,amt:1000,date:out.d,from:0,to:1};
 await post('ledger/del',{id:out.id},false);
 await post('ledger/edit',{note:'Posting',id:out.id,dir:'o',amt:999},false);
 await post('ledger/link-transfer',{...pair,amt:999},false);
 await post('ledger/link-transfer',{...pair,other:out.id},false);
 assert.deepEqual(rows(),[out,first,second]);
 const oldLV=(await post('sync')).lv;
 const linked=await post('ledger/link-transfer',pair);
 assert(linked.transfer_id);
 assert.deepEqual(rows().map(x=>x.transfer_id),[linked.transfer_id,null,linked.transfer_id]);
 assert((await post('sync')).lv>oldLV);
 await post('ledger/link-transfer',{...pair,other:first.id},false);
 await post('ledger/del',{id:out.id,transfer_id:linked.transfer_id});
 assert.deepEqual(rows(),[first]);
 db.exec('DELETE FROM lentries');
 const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
 const day=Number(today.slice(-2));
 for(const [name,amt,change] of [['Paid',-100000,100000],['Partial',-100000,40000],['Credit',-100000,110000],['Limit',200000,-4500],['Unused',200000,0],['Zero',0,-700]]){
  await post('ledger/acc',{act:'add',name,kind:'c',amt,bday:day,dmode:'date',dval:day});
  const acc=prepare('SELECT id FROM laccts WHERE name=?').bind(name).first().id;
  if(change)await post('ledger/add',{note:'Posting',acc,amt:Math.abs(change),dir:change>0?'i':'o',date:today});
  if(name==='Partial')db.prepare("INSERT INTO lentries(uid,dir,amt,d,acc,pend) VALUES(1,'i',60000,?,?,1)").run(today,acc);
 }
 await worker.scheduled({},env,{});
 await worker.scheduled({},env,{});
 const reminders=db.prepare("SELECT name,amt FROM notes WHERE kind='acdue' ORDER BY name").all();
 assert.deepEqual(reminders.map(n=>[n.name,n.amt]),[['Limit',4500],['Partial',60000],['Zero',700]]);
 db.exec('DELETE FROM lentries');
 // Phase two: repeat the same submission and allow distinct intentional entries.
 for(const date of ['2026-02-29','2026-02-31','2025-13-01','2025-1-1','0000-01-01']){
  await post('ledger/add',{note:'Posting',amt:100,date},false);
  await post('ledger/transfer',{out:'Transfer',in:'Transfer',amt:100,from:0,to:1,date},false);
  await post('entry',{phone:'9000000001',amt:100,due:date},false);
 }
 const purchase={note:'Posting',operationId:'test-transaction-01',amt:111,dir:'o',date:'2024-02-29'};
 await post('ledger/add',purchase);
 assert.equal((await post('ledger/add',purchase)).replayed,true);
 await post('ledger/add',{note:'Posting',...purchase,amt:112},false);
 await post('ledger/add',{note:'Posting',...purchase,operationId:'test-transaction-02'});
 assert.equal(rows().length,2);
 await post('ledger/del',{id:rows()[0].id});
 await post('ledger/add',purchase);
 assert.equal(rows().length,1);
 const transfer={out:'Transfer',in:'Transfer',operationId:'test-transaction-03',amt:200,from:0,to:1};
 await post('ledger/transfer',transfer);
 await post('ledger/transfer',transfer);
 assert.equal(rows().length,3);
 const shared={note:'Shared',operationId:'test-transaction-04',amt:300,phone:'9000000001',dir:'g',lacc:0};
 await post('entry',shared);
 await post('entry',shared);
 assert.equal(prepare('SELECT count(*) n FROM entries').first().n,1);
 assert.equal(rows().length,4);
 db.exec("WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<501) INSERT INTO lentries(uid,dir,amt,d,pend) SELECT 1,'i',100,'2026-01-01',1 FROM n");
 const ids=rows().filter(x=>x.pend).map(x=>x.id);
 const assigned=await post('ledger/assign',{ids,acc:1});
 assert.equal(assigned.updated,501);
 assert.equal(rows().filter(x=>x.pend).length,0);
 assert.equal((await post('ledger/assign',{ids,acc:1})).updated,0);
 const dir=mkdtempSync(join(tmpdir(),'khata-test-')),file=join(dir,'snapshot.sqlite');
 await backup(db,file);
 const restored=new DatabaseSync(file,{readOnly:true});
 try{
  assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(restored.prepare('SELECT * FROM lentries ORDER BY id').all(),rows());
  assert.equal(restored.prepare('SELECT count(*) n FROM receipts').get().n,4);
 }finally{restored.close();unlinkSync(file);rmdirSync(dir)}
 // A session revoked by another Worker must stop authorizing subsequent saves.
 const otherWorker=await load('other-session');
 await otherWorker.fetch(new Request('https://fixture.invalid/logout',{
  method:'POST',headers:{authorization:'Bearer fixture'},body:'{}'
 }),env,{});
 assert.equal(prepare('SELECT COUNT(*) n FROM sess').first().n,0);
 const count=rows().length;
 await post('ledger/add',{note:'Posting',amt:100,dir:'i'},false);
 assert.equal(rows().length,count);
 db.exec('DELETE FROM lentries');
 db.exec("DROP TRIGGER audit_removed_lentries; DROP TRIGGER audit_classification; DROP TRIGGER detach_master; DELETE FROM meta WHERE k='master1'; DROP INDEX transfer_leg; ALTER TABLE lentries DROP COLUMN transfer_id; UPDATE meta SET v='28' WHERE k='mig'; INSERT INTO lentries(uid,amt,dir,d,cat) VALUES(1,200,'i','2026-01-01','Transfer')");
 await (await load(2)).scheduled({},env,{});
 assert.equal(rows()[0].transfer_id,null);
 assert.equal(rows()[0].amt,200);
 db.exec("UPDATE meta SET v='28' WHERE k='mig'; ALTER TABLE parties RENAME COLUMN n TO broken");
 await assert.rejects((await load(3)).scheduled({},env,{}),/no such column/);
 assert.equal(prepare("SELECT v FROM meta WHERE k='mig'").first().v,'28');
 console.log('Financial and session regression tests passed');
}catch(e){console.error(e.message);process.exitCode=1}

await import('./expenses.mjs');
