import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {db,prepare,env,worker,post} from './sqlite-fixture.mjs';
await worker.scheduled({},env,{});
const now=Date.now(),a='9000000000',b='9000000001';
db.exec(`
 INSERT INTO users(ph,name) VALUES('${a}','A'),('${b}','B');
 INSERT INTO parties(uid,ph,n) VALUES(1,'${b}','B'),(2,'${a}','A');
 INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Bank','b',42),(2,'Card','c',-50);
 INSERT INTO ledgers(uid,ob) VALUES(1,900),(2,-205);
 INSERT INTO entries(a,b,amt,dir,note,d,st,kh,due)
 VALUES('${a}','${b}',4321,'g','₹89','2024-02-29','a',NULL,'2024-03-01'),
 ('${b}','${a}',173,'r','draft','2024-04-01','a','Personal',NULL),
 ('${a}','${b}',900,'r','other','2024-05-01','a','Family',NULL);
 INSERT INTO lentries(uid,amt,dir,note,cat,d,acc,eid,own,pend,dued)
 VALUES(1,4321,'o','A','', '2024-02-29',1,1,0,0,1),
 (2,4321,'i','B','', '2024-02-29',2,1,0,1,0),
 (1,190,'i','manual','Work','2024-05-01',1,2,1,0,0),
 (1,900,'i','other','', '2024-05-01',0,3,0,0,0);
 INSERT INTO cutx VALUES(2,1);
 INSERT INTO dstage VALUES(1,'2024-03-01','od');
 INSERT INTO dues VALUES(1);
 INSERT INTO khdel(a,b,k,at) VALUES('${b}','${a}','Personal',${now});
`);
prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)').bind(createHash('sha256').update('fixture').digest('hex'),now,now).run();
const tok=(await post('admin',{act:'login',key:env.ADMIN_KEY})).tok;
const admin=(act,args={},ok=true)=>post('admin',{act,tok,...args},ok);
const accept=(ok=true)=>post('khata/delete/act',{act:'accept',id:1},ok);
const restore=(id,ok=true)=>admin('binrestore',{id},ok);
const all=sql=>db.prepare(sql).all();
const image=()=>Object.fromEntries(['users','parties','ledgers','laccts','entries','lentries','cutx','dues','dstage','cuts'].map(t=>[t,
 all('SELECT '+(t==='users'?'id,ph,name':'*')+' FROM '+t+' ORDER BY 1,2'.replace(',2',t==='dues'?'':',2'))]));
// Both private tags must survive even when the debit and credit share an eid.
await post('ledger/expense',{id:1,dir:'o',expense:'Food',previous:null});
db.exec('UPDATE lentries SET pend=0 WHERE id=2');
prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,2,?,?)').bind(createHash('sha256').update('peer').digest('hex'),now,now).run();
const tagged=await worker.fetch(new Request('https://fixture.invalid/ledger/expense',{
 method:'POST',headers:{authorization:'Bearer peer'},
 body:JSON.stringify({id:2,dir:'i',expense:'Others',previous:null,confirmed:true})
}),env,{});
assert.equal(tagged.status,200);
const before=image();
assert.deepEqual(before.lentries.slice(0,2).map(x=>[x.uid,x.amt,x.expense]),[[1,4321,'Food'],[2,4321,'Others']]);
db.exec("CREATE TRIGGER fail_save BEFORE INSERT ON khbin BEGIN SELECT RAISE(ABORT,'no space'); END;");
await accept(false);assert.deepEqual(image(),before);assert.equal(all('SELECT id FROM khdel').length,1);
db.exec('DROP TRIGGER fail_save;');
db.exec("CREATE TRIGGER fail_purge BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT,'busy'); END;");
await accept(false);assert.deepEqual(image(),before);assert.equal(all('SELECT id FROM khbin').length,0);
db.exec('DROP TRIGGER fail_purge;');
await accept();
const bin=(await admin('binlist')).rows;
assert.equal(bin.length,1);assert.equal(bin[0].n,2);
assert.deepEqual(image().lentries.map(e=>e.id),[1,2,3,4]);assert.deepEqual(image().entries.map(e=>e.id),[3]);
const deleted=image();
db.exec("CREATE TRIGGER fail_restore BEFORE INSERT ON entries BEGIN SELECT RAISE(ABORT,'conflict'); END;");
await restore(1,false);assert.deepEqual(image(),deleted);assert.equal((await admin('binlist')).rows.length,1);
db.exec('DROP TRIGGER fail_restore;');
assert.deepEqual(deleted.lentries,before.lentries.map(e=>Object.assign(Object.create(null),e,{eid:e.eid===3?3:null})));
const restored={...before,lentries:deleted.lentries};
db.exec("INSERT INTO entries(id,a,b,amt,dir,d,st) VALUES(2,'9000000002','9000000003',111,'g','2024-06-01','a')");
const conflict=image();await restore(1,false);assert.deepEqual(image(),conflict);db.exec('DELETE FROM entries WHERE id=2');
// Interleave a real admin restore between an owner's version check and
// the guarded opening write. Neither the write nor its receipt can survive.
const initial=await post('sync',{pendingRecovery:1,ledgerChanges:1,rev:-1});
const originalBatch=env.DB.batch;
let repeated;
env.DB.batch=async statements=>{
 if(statements.length===2&&!repeated){
  env.DB.batch=originalBatch;
  repeated=await Promise.all([restore(1),restore(1)]);
 }
 return originalBatch(statements);
};
try{
 await post('ledger/open',{operationId:'owner-open-in-flight',amt:3000,date:'2024-02-29',pendingOwner:initial.pendingOwner,reviewVersion:{rev:initial.rev,lv:initial.lv}},false);
}finally{env.DB.batch=originalBatch}
assert.equal(all("SELECT op FROM receipts WHERE op='owner-open-in-flight'").length,0);
assert.equal(repeated.filter(r=>r.replayed).length,1);
assert.deepEqual(image(),restored);
assert.equal((await restore(1)).replayed,1);
assert.deepEqual(image(),restored);assert.equal((await admin('binlist')).rows.length,0);
const archive=(ent,at=now)=>db.prepare("INSERT INTO khbin(a,b,k,at,n,ent) VALUES(?,?,'Personal',?,1,?)").run(a,b,at,ent).lastInsertRowid;
const legacy=JSON.stringify([{...before.entries[0],id:42}]);
const old=archive(legacy,now-16*86400000);
await restore(old,false);await restore(archive('{'),false);
const oldRecord=archive(legacy);assert.equal((await restore(oldRecord)).legacy,1);
assert.deepEqual(all('SELECT * FROM entries WHERE id=42'),[{...before.entries[0],id:42}].map(e=>Object.assign(Object.create(null),e)));
assert.equal(all('SELECT ent FROM khbin WHERE id='+old)[0].ent,legacy);
for(let i=0;i<101;i++)archive(legacy);
const page1=await admin('binlist');assert.equal(page1.rows.length,100);
const page2=await admin('binlist',{before:page1.next});
assert.equal(page2.rows.length,2);assert.equal(page2.next,0);
assert.equal(new Set([...page1.rows,...page2.rows].map(r=>r.id)).size,102);
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
console.log('Atomic archive, linked restore, retry, conflicts, legacy, retention and pagination passed');

// Exercise a real v2 shape in the same owners' fixture. No reconstruction.
const v2=JSON.parse(all('SELECT ent FROM khbin WHERE id=1')[0].ent);
assert.equal(v2.v,3);
v2.v=2;
v2.entries=[{...v2.entries[0],id:1001}];
v2.lentries=[{...before.lentries[0],id:1001,eid:1001}];
delete v2.lentries[0].expense;
v2.dues=[];v2.cutx=[];v2.dstage=[];
await restore(archive(JSON.stringify(v2)));
assert.equal(all('SELECT expense FROM lentries WHERE id=1001')[0].expense,null);
console.log('Two-owner ₹43.21 recovery and unclassified v2 restore passed');

// Completed requests are history, not a source of credentials.
const user='9000000012';
db.prepare("INSERT INTO users(ph,name,salt,pw,tpw,tpx) VALUES(?,'Reset case','old','before','old-link',?)").run(user,now+60000);
const userId=db.prepare('SELECT id FROM users WHERE ph=?').get(user).id;
db.prepare("INSERT INTO sess(uid,h,at,seen) VALUES(?,'sample',?,?)").run(userId,now,now);
db.prepare("INSERT INTO resets(ph,at,tp,done) VALUES(?,?,'OLD',1)").run(user,now);
const id0=db.prepare('INSERT INTO resets(ph,at) VALUES(?,?)').run(user,now).lastInsertRowid;
const history=(await admin('list')).reqs.find(r=>r.phone===user&&r.done);
assert.ok(history.code,'Retain Used label for the legacy admin');
assert.equal(history.code,'•');
assert.equal((await admin('list')).reqs.find(r=>r.id===id0).code,null);
const resetArgs={id:id0,phone:user,pw:'fixture-only-1234'};
const account=()=>db.prepare('SELECT salt,pw,tpw,tpx FROM users WHERE id=?').get(userId);
const stale=account(),others=()=>db.prepare('SELECT uid,h FROM sess WHERE uid<>? ORDER BY h').all(userId),active=others();
db.exec("CREATE TRIGGER reject_reset BEFORE DELETE ON sess WHEN OLD.h='sample' BEGIN SELECT RAISE(ABORT,'simulated failure'); END");
await admin('reset',resetArgs,false);
assert.deepEqual(account(),stale);
assert.equal(db.prepare('SELECT done FROM resets WHERE id=?').get(id0).done,0);
db.exec('DROP TRIGGER reject_reset');
await admin('reset',resetArgs);
const changed=account();
assert.notEqual(changed.salt,stale.salt);
assert.equal(changed.tpw,null);
assert.equal(changed.tpx,0);
assert.equal(db.prepare("SELECT COUNT(*) n FROM sess WHERE h='sample'").get().n,0);
await admin('reset',resetArgs,false);
assert.deepEqual(account(),changed);
assert.deepEqual(others(),active);
const dashboard=(await admin('users')).users;
for(const person of dashboard){
 const expected=db.prepare('SELECT COUNT(*) n FROM entries WHERE a=? OR b=?').get(person.ph,person.ph).n;
 assert.equal(person.ec,expected);
}
console.log('Reset rollback, replay, session isolation, history privacy and admin counts passed');
db.close();
