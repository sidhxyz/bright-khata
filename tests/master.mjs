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
function add(peer='9000000003',acc=1){
 const id=db.prepare("INSERT INTO entries(a,b,amt,dir,note,d,st) VALUES(?,?,50000,'g','Rahul','2024-01-01','a')").run(a,peer).lastInsertRowid;
 const lid=db.prepare("INSERT INTO lentries(uid,dir,amt,d,note,eid,acc,expense) VALUES(1,'o',50000,'2024-01-01','Rahul',?,?,'Food')").run(id,acc).lastInsertRowid;
 return {id,lid};
}
const rm=({id,lid},approval=false)=>({id:lid,eid:id,approval,...one('SELECT rev expectedRev,lv expectedLv FROM users WHERE id=1')});
const balance=()=>500000-one('select coalesce(sum(amt),0) n from lentries where uid=1 and acc=1').n;
const entry=id=>one('select * from entries where id='+id);
const row=id=>one('select * from lentries where id='+id);
for(const action of ['khata','expense','ledger']){
 db.exec('DELETE FROM entries;DELETE FROM lentries');
 const t=add();assert.equal(balance(),450000);
 if(action==='khata')await ok('entry/act',{id:t.id,act:'delete'});
 if(action==='expense')await ok('ledger/expense',{id:t.lid,dir:'o',expense:null,previous:'Food'});
 if(action==='ledger'){const body=rm(t);await ok('ledger/del',body);await conflict('ledger/del',body)}
 assert.equal(balance(),action==='ledger'?500000:450000);
 assert.equal(!!entry(t.id),action==='expense');
 assert.equal(!!row(t.lid),action!=='ledger');
 assert.equal(!!row(t.lid)?.expense,action==='khata');
 if(action==='khata')assert.equal(row(t.lid).eid,null);
 console.log(action,balance()/100);
}
const t=add(b),other=add(b);
db.exec("INSERT INTO lentries(uid,dir,amt,d,eid,acc) VALUES(2,'i',50000,'2024-01-01',"+t.id+",2)");
const body=rm(t,true);
await conflict('ledger/del',{...body,approval:false});
assert.equal((await ok('ledger/del',body)).pending,true);
assert(row(t.lid)&&entry(t.id));
await ok('entry/act',{id:t.id,act:'keep'},2);
assert(row(t.lid)&&entry(t.id));
await ok('ledger/del',rm(t,true));
await ok('entry/act',{id:t.id,act:'delete',ok:1},2);
assert(!row(t.lid)&&!entry(t.id));assert(row(other.lid)&&entry(other.id));
assert.equal(one('select eid from lentries where uid=2').eid,null);
assert.equal(one("select count(*) n from deletion_log where kind='approval:lentries'").n,1);
assert(!one('select * from deletion_actor'));
console.log('shared rejection, approval, audit, independent peer and duplicate guards passed');
// A stale approval cannot erase an edited posting.
const edited=add(b);
await ok('ledger/del',rm(edited,true));
db.exec('UPDATE lentries SET amt=49900 WHERE id='+edited.lid);
await conflict('entry/act',{id:edited.id,act:'delete',ok:1},2);
assert.equal(row(edited.lid).amt,49900);assert(entry(edited.id));
await ok('entry/act',{id:edited.id,act:'keep'},2);
const detached=add();
await ok('entry/act',{id:detached.id,act:'delete'});
assert.equal(row(detached.lid).eid,null);
await ok('ledger/del',{id:detached.lid});assert(entry(other.id));
const transfer='test-pair';
db.exec("INSERT INTO lentries(uid,amt,dir,d,acc,transfer_id) VALUES(1,400,'o','2024-01-01',0,'test-pair'),(1,400,'i','2024-01-01',1,'test-pair')");
const leg=one("SELECT id FROM lentries WHERE transfer_id='test-pair'");
await ok('ledger/del',{...leg,transfer_id:transfer});
assert.equal(one("SELECT count(*) n FROM lentries WHERE transfer_id='test-pair'").n,0);
assert.equal(one("SELECT count(*) n FROM deletion_log WHERE json_extract(original,'$.transfer_id')='test-pair'").n,2);
db.exec("INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Card','c',-40000)");
const card=add('9000000003',4);
await ok('entry/act',{id:card.id,act:'delete'});
assert.equal(row(card.lid).amt,50000);assert.equal(row(card.lid).acc,4);
await ok('ledger/del',{id:card.lid});assert(!row(card.lid));
assert.equal(one('PRAGMA integrity_check').integrity_check,'ok');
console.log('Edit race, detached record, paired transfer and card passed');
