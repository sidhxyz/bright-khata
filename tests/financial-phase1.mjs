// Node 24, isolated SQLite, no outbound traffic.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {db,worker,env} from './sqlite-fixture.mjs';
globalThis.fetch=async()=>{throw Error('Unexpected network access')};
await worker.scheduled({},env,{});
const now=Date.now(),a='9000000000',b='9000000001',c='9000000002';
db.exec(`INSERT INTO users(ph,name) VALUES('${a}','A'),('${b}','B'),('${c}','C');
 INSERT INTO parties(uid,ph) VALUES(1,'${b}'),(1,'${c}'),(1,'9000000003');
 INSERT INTO laccts(uid,name,kind,ob,isdef) VALUES(1,'Bank','b',500000,1),(2,'B bank','b',100000,1),(3,'C bank','b',100000,1);`);
for(const uid of [1,2,3])db.prepare('INSERT INTO sess(uid,h,at,seen) VALUES(?,?,?,?)').run(uid,createHash('sha256').update(String(uid)).digest('hex'),now,now);
const call=async(path,body,uid=1)=>{
 const r=await worker.fetch(new Request('https://fixture.invalid/'+path,{method:'POST',headers:{authorization:'Bearer '+uid},body:JSON.stringify(body)}),env,{});
 const data=await r.json();
 return {...data,status:r.status};
};
const ok=async(...args)=>{const r=await call(...args);assert.equal(r.status,200,JSON.stringify(r));return r};
const conflict=async(...args)=>assert.equal((await call(...args)).status,409);
const rows=sql=>db.prepare(sql).all(),one=sql=>db.prepare(sql).get();
const date='2026-12-28',credit={note:'Payment',dir:'i',amt:7512,acc:1,date};
const sync=()=>ok('sync',{rev:-1});
const image=()=>['entries','lentries','laccts','ledgers'].map(t=>rows('SELECT * FROM '+t+' ORDER BY 1'));
const race=async(p,x,y)=>assert.deepEqual((await Promise.all([call(p,x),call(p,y)])).map(z=>z.status).sort(),[200,409]);
await ok('ledger/add',{...credit,operationId:'first-original-001'});
const copy={note:credit.note,sourceId:1,phone:b,dir:'r',amt:7512,date};
await race('entry/copy',copy,copy);
const copied=image();
await conflict('entry/copy',{...copy,phone:c});
await conflict('entry/copy',{...copy,sourceId:2});
await conflict('entry/copy',{...copy,phone:c},2);
assert.deepEqual(image(),copied);
assert.equal(one('SELECT count(*) n FROM entries').n,1);
assert.equal(one("SELECT sum(amt) n FROM lentries WHERE uid=2 AND dir='o' AND pend=0").n,7512);
await ok('ledger/add',{...credit,operationId:'second-original-02'});
await ok('entry/copy',{...copy,sourceId:3});
assert.equal(one('SELECT count(*) n FROM entries').n,2);
// A stale version must fail even if two devices submit together.
const old=(await sync()).lv;
await race('ledger/revise',{...credit,id:1,expectedLv:old,amt:12000},{...credit,id:1,expectedLv:old,amt:9000});
await conflict('ledger/revise',{...credit,id:1,expectedLv:old});
const prior=image();
await conflict('ledger/edit',{...credit,id:1});
await conflict('ledger/edit',{...credit,id:1,expense:'Salary',original:{}});
await conflict('ledger/edit',{...credit,id:1,expectedLv:null});
assert.deepEqual(image(),prior);
await ok('ledger/edit',{...credit,id:1,expectedLv:(await sync()).lv});
await ok('ledger/transfer',{out:'Transfer',in:'Transfer',from:0,to:1,date,amt:2500,operationId:'transfer-origin-001'});
const pair=rows("SELECT * FROM lentries WHERE transfer_id IS NOT NULL");
const lv=(await sync()).lv;
const edit=(x,amt)=>({note:x.note,id:x.id,dir:x.dir,transfer_id:x.transfer_id,amt,acc:x.acc,date,expectedLv:lv});
await race('ledger/revise',edit(pair[0],6000),edit(pair[1],7000));
assert.equal(one("SELECT count(DISTINCT amt) n FROM lentries WHERE transfer_id IS NOT NULL").n,1);
await conflict('ledger/revise',edit(pair[1],7500));
const pairImage=image();
for(const leg of pair)await conflict('ledger/edit',{...leg,date,amt:300});
assert.deepEqual(image(),pairImage);
const original={dir:'g',amt:5050,note:'Move',d:date,kh:'',due:''};
await ok('entry',{...original,phone:b,date,lacc:1,operationId:'move-original-001'});
const id=one('SELECT max(id) n FROM entries').n;
const request={id,phone:c,original,operationId:'move-request-0001'};
const before=image();
await conflict('entry/move',request);
await conflict('entry/khata',{id,mode:'move',kh:'Other',operationId:'blocked-move-001'});
assert.deepEqual(image(),before);
assert.equal(one("SELECT count(*) n FROM meta WHERE k LIKE 'move:%'").n,0);
// Seed pre-upgrade requests exactly as the legacy application persisted them.
function legacy(op){
 db.prepare('UPDATE entries SET del=? WHERE id=?').run(a,id);
 db.prepare('INSERT INTO meta(k,v) VALUES(?,?)').run('move:'+id,JSON.stringify({uid:1,target:2,peer:2,op}));
 db.prepare('INSERT INTO receipts(uid,op,digest) VALUES(1,?,?)').run(op,createHash('sha256').update('/entry/move '+JSON.stringify({...request,operationId:op})).digest('hex'));
}
legacy(request.operationId);
assert((await ok('entry/move',request)).replayed);
assert.equal(one('SELECT count(*) n FROM entries').n,3);
await conflict('entry/move',{...request,operationId:'move-request-0002'});
await ok('entry/act',{id,act:'keep'},2);
assert.deepEqual(image(),before);
legacy('move-request-0003');
await ok('entry/act',{id,act:'keep'});
assert.deepEqual(image(),before);
legacy('move-request-0004');
const approve={id,act:'delete',ok:1};
const pending=image();
db.exec("CREATE TRIGGER abort_move BEFORE INSERT ON lentries WHEN NEW.uid=3 BEGIN SELECT RAISE(ABORT,'busy'); END");
const log=console.error;
try{
 console.error=()=>{};
 assert.equal((await call('entry/act',approve,2)).status,500);
}finally{console.error=log}
assert.deepEqual(image(),pending);
db.exec('DROP TRIGGER abort_move');
await ok('entry/act',approve,2);
assert.equal(one('SELECT count(*) n FROM entries').n,3);
assert.equal(one('SELECT b FROM entries WHERE amt=5050').b,c);
assert.deepEqual(rows('SELECT uid FROM lentries WHERE amt=5050 ORDER BY uid').map(x=>x.uid),[1,3]);
assert.equal(one('SELECT id FROM lentries WHERE uid=1 AND amt=5050').id,before[1].find(x=>x.uid===1&&x.amt===5050).id);
await ok('entry',{...original,phone:'9000000003',date,lacc:0,operationId:'move-without-peer1'});
const direct={...request,id:one('SELECT max(id) n FROM entries').n,operationId:'direct-transfer-001'};
await conflict('entry/move',direct);
assert.equal(one('SELECT count(*) n FROM entries').n,4);
console.log('Owner copy, revision conflicts, legacy edit, move consent, abort, replay and disabled new moves passed');

// Legacy clients may still ask to move all postings to Cash on delete.
const originalBooks=image();
await conflict('ledger/acc',{act:'del',id:1});
assert.deepEqual(image(),originalBooks);
await conflict('ledger/acc',{act:'del',id:2});
for(const opening of [500000,-500000,0]){
 const account=Number(db.prepare("INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Close','b',?)").run(opening).lastInsertRowid);
 const state=image();
 if(opening){
  await conflict('ledger/acc',{act:'del',id:account});
  assert.deepEqual(image(),state);
 }else{
  // Account still referenced by a restorable archive even without live rows.
  const archive=db.prepare("INSERT INTO khbin(a,b,k,at,n,ent) VALUES(?,?,'Personal',?,1,?)")
    .run(a,b,Date.now(),JSON.stringify({v:3,lentries:[{uid:1,acc:account}]})).lastInsertRowid;
  await conflict('ledger/acc',{act:'del',id:account});
  assert.deepEqual(image(),state);
  db.prepare('UPDATE khbin SET at=0 WHERE id=?').run(archive);
  await ok('ledger/acc',{act:'del',id:account});
  db.prepare("INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Used','b',0)").run();
  const acc=one('SELECT max(id) id FROM laccts').id;
  await ok('ledger/add',{...credit,acc,operationId:'history-original-001'});
  const used=image();
  await conflict('ledger/acc',{act:'del',id:acc});
  assert.deepEqual(image(),used);
 }
}
console.log('Deletion preserves signed openings and posting links, including legacy calls');
// Race for the final space in an independent user's Ledger.
const capacity=()=>one('SELECT count(*) n FROM lentries WHERE uid=3').n;
db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${19999-capacity()})
 INSERT INTO lentries(uid,dir,amt,d) SELECT 3,'i',1,'2026-01-01' FROM n`);
assert.equal(capacity(),19999);
const last=i=>call('ledger/add',{...credit,acc:0,operationId:'capacity-fixture-000'+i},3);
// Hold both write batches until both requests finish reading.
const batch=env.DB.batch;
let writes=0,release;
const ready=new Promise(resolve=>{release=resolve});
env.DB.batch=async statements=>{
 if(statements.length===3){
  if(++writes===2)release();
  await ready;
 }
 return batch(statements);
};
const lastTwo=await Promise.all([last(1),last(2)]);
env.DB.batch=batch;
assert.equal(writes,2);
assert.equal(capacity(),20000);
const winner=lastTwo.findIndex(x=>x.status===200)+1;
assert(winner&&lastTwo.some(x=>x.status===400));
assert.equal((await last(winner)).status,200);
assert.equal(capacity(),20000);
assert.equal(one("SELECT count(*) n FROM receipts WHERE uid=3 AND op LIKE 'capacity-fixture-%'").n,1);
console.log('Capacity race and committed replay passed');

// Exact .83 account-less /entry bodies from Ledger Copy and from the
// destination step of a party move. Fresh operation IDs must not help.
const savedBooks=image();
const oldCopy={phone:c,name:'C',dir:'g',date,amt:5050,note:'Move',due:''};
await Promise.all([oldCopy,{...oldCopy,kh:''}].map(async(body,i)=>{
 await conflict('entry',body);
 await conflict('entry',{...body,operationId:'legacy-intent-000'+i});
}));
const historical={...oldCopy,kh:'',operationId:'legacy-already-saved-01'};
db.prepare('INSERT INTO receipts(uid,op,digest) VALUES(1,?,?)')
 .run(historical.operationId,createHash('sha256').update('/entry '+JSON.stringify(historical)).digest('hex'));
await conflict('entry',historical);
assert.deepEqual(image(),savedBooks);
const linked={...oldCopy,lacc:0,operationId:'ordinary-save-00001'};
await ok('entry',linked);
assert((await ok('entry',linked)).replayed);
const src=one('SELECT max(id) n FROM entries').n;
const partyCopy={...oldCopy,phone:b,kh:'',sourceId:src,operationId:'party-retry-00001'};
await conflict('entry/party-copy',{...partyCopy,amt:999});
await conflict('entry/party-copy',{...partyCopy,phone:'9000000003'},2);
await Promise.all([ok('entry/party-copy',partyCopy),ok('entry/party-copy',partyCopy)]);
assert.equal(one('SELECT max(id) n FROM entries').n,src+1);
assert((await ok('entry/party-copy',partyCopy)).replayed);
assert((await sync()).ledger.rows.length);
console.log('Legacy copy, move, pair and ordinary edit gates, reads and intentional party copy passed');

// Two devices each see the last two available slots for a paired transfer.
db.exec("DELETE FROM lentries WHERE id IN (SELECT id FROM lentries WHERE uid=3 AND transfer_id IS NULL AND amt=1 ORDER BY id DESC LIMIT "+(capacity()-19998)+")");
const endPair=i=>call('ledger/transfer',{out:'Transfer',in:'Transfer',from:0,to:3,date,amt:75,operationId:'last-transfer-slot-0'+i},3);
assert.equal(capacity(),19998);
let arrivals=0,unlock;
const gate=new Promise(resolve=>{unlock=resolve});
env.DB.batch=async statements=>{
 if(statements.length===4){
  if(++arrivals===2)unlock();
  await gate;
 }
 return batch(statements);
};
const results=await Promise.all([endPair(1),endPair(2)]);
env.DB.batch=batch;
assert.equal(arrivals,2);
assert.equal(capacity(),20000);
assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
assert.equal(one("SELECT COUNT(*) n FROM receipts WHERE uid=3 AND op LIKE 'last-transfer-slot-%'").n,1);
assert.equal(one("SELECT COUNT(*) n FROM lentries WHERE uid=3 AND transfer_id IS NOT NULL").n,2);
assert((await endPair(results.findIndex(r=>r.status===200)+1)).replayed);
console.log('Final two transfer slots, atomic rollback and replay passed');

const copyKh={id:direct.id,mode:'copy',kh:'Backup',operationId:'safe-copy-khata-01'};
const source=one('SELECT * FROM entries WHERE id='+direct.id);
await ok('entry/khata',copyKh);
assert((await ok('entry/khata',copyKh)).replayed);
assert.deepEqual(one('SELECT * FROM entries WHERE id='+direct.id),source);
assert.equal(one("SELECT count(*) n FROM entries WHERE kh='Backup'").n,1);
