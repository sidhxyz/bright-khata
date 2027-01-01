// Node 24, rollback-capable in-memory SQLite only. No external delivery.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {db,env,worker} from './sqlite-fixture.mjs';
globalThis.fetch=async()=>{throw Error('No external network')};
const now=Date.parse('2026-12-19T05:00Z');
Date.now=()=>now;
const run=()=>worker.scheduled({},env,{});
await run();
const a='9000000000',phone='9000000001';
db.exec(`INSERT INTO users(ph,name) VALUES('${a}','A'),('${phone}','B');
 INSERT INTO parties(uid,ph,n) VALUES(1,'${phone}','B'),(2,'${a}','A')`);
for(const id of [1,2])db.prepare('INSERT INTO sess(uid,h,at,seen) VALUES(?,?,?,?)').run(id,createHash('sha256').update(String(id)).digest('hex'),now,now);
const call=async(p,b={},id=1,status=200)=>{
 const response=await worker.fetch(new Request('https://fixture.invalid/'+p,{method:'POST',headers:{authorization:'Bearer '+id},body:JSON.stringify(b)}),env,{});
 const j=await response.json();
 assert.equal(response.status,status,p+' '+JSON.stringify(j));return j;
};
const rows=sql=>db.prepare(sql).all().map(r=>({...r}));
const one=sql=>Object.values(rows(sql)[0])[0];
const entry={note:'Original',phone,amt:10005,dir:'g',date:'2026-01-01',lacc:0,operationId:'fixture-entry-0001'};
await call('entry',{...entry,lacc:999},1,409);
assert.equal(one('select count(*) from entries'),0);
// Simulate another device removing an account between preflight and commit.
db.exec("INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Bank','b',0)");
const batch=env.DB.batch;
env.DB.batch=statements=>{
 if(statements.length>4){env.DB.batch=batch;db.exec('DELETE FROM laccts WHERE id=1')}
 return batch(statements);
};
await call('entry',{...entry,lacc:1},1,409);
assert.equal(one('SELECT count(*) FROM entries'),0);
assert.equal(one('SELECT count(*) FROM receipts'),0);
await call('entry',entry);
const original={amt:10005,d:entry.date,note:entry.note,due:'',kh:''};
const edit={note:entry.note,id:1,original,amt:10001,date:entry.date};
await call('entry/edit',edit);
await call('entry/edit',{...edit,amt:10005,note:'stale'},2,409);
assert.deepEqual(rows('SELECT DISTINCT amt FROM lentries WHERE eid=1'),[{amt:10001}]);
assert.equal(one('SELECT amt FROM entries WHERE id=1'),10001);
// Race after the preflight comparison. The losing editor must not
// change either linked ledger row.
env.DB.batch=statements=>{
 env.DB.batch=batch;
 db.exec("UPDATE entries SET note='concurrent' WHERE id=1");
 return batch(statements);
};
await call('entry/edit',{...edit,original:{...original,amt:10001},amt:4700},1,409);
assert.deepEqual(rows('SELECT DISTINCT amt FROM lentries WHERE eid=1'),[{amt:10001}]);
assert.equal(one('SELECT note FROM entries WHERE id=1'),'concurrent');
const copy={id:1,mode:'copy',kh:'Other',operationId:'fixture-copy-0001'};
const both=await Promise.all([call('entry/khata',copy),call('entry/khata',copy)]);
assert.equal(both.filter(j=>j.replayed).length,1);
assert.equal(one("SELECT COUNT(*) FROM entries WHERE kh='Other'"),1);
await call('entry/khata',{...copy,kh:'Third'},1,409);
console.log('Missing account, stale edits, linked values and concurrent copy replay passed');
const seed=(dir,amt,due=null,st='a',kh='Test')=>db.prepare('INSERT INTO entries(a,b,dir,amt,d,due,st,kh) VALUES(?,?,?,?,?,?,?,?)').run(a,phone,dir,amt,entry.date,due,st,kh).lastInsertRowid;
const hidden=seed('g',15000,'2026-12-19');
db.prepare('INSERT INTO cuts(uid,ph,cut) VALUES(1,?,?)').run(phone,hidden);
seed('g',9000,'2026-12-19');seed('r',5000);
await run();await run();
assert.deepEqual(rows("SELECT uid,amt,name FROM notes WHERE kind='due' ORDER BY uid"),[{uid:1,amt:4000,name:'get'},{uid:2,amt:19000,name:'give'}]);
const pending=seed('g',200,null,'p');
await call('entry/act',{id:pending,act:'accept'},1,409);
await call('entry/act',{id:pending,act:'accept'},2);
await call('entry/act',{id:pending,act:'reject'},2,409);
const reject=seed('g',500,null,'p');
await call('entry/act',{id:reject,act:'reject'},2);
assert.deepEqual(rows('SELECT st FROM entries WHERE id>='+pending+' ORDER BY id'),[{st:'a'},{st:'x'}]);
console.log('Per-user due FIFO, stage deduplication and recipient-only legacy decisions passed');
const add=db.prepare("INSERT INTO notes(uid,kind,name,at) VALUES(1,'msg','Notice',?)");
for(let n=0;n<55;n++)add.run(now);
const snap=await call('sync');
assert.equal(snap.notes.length,56);
const ids=snap.notes.slice(0,50).map(n=>n.id);
add.run(now);
await call('note',{act:'read',ids});
assert.equal(one('SELECT count(*) FROM notes WHERE uid=1 AND seen=0'),7);
const next=await call('sync',{rev:snap.rev});
assert(next.rev>snap.rev);
await call('note',{act:'clear',id:ids[0]});
const last=await call('sync',{rev:next.rev});
assert(last.rev>next.rev&&!last.notes.some(x=>x.id===ids[0]));
assert.equal(one('SELECT count(*) FROM notes WHERE uid=2 AND seen=1'),0);
console.log('Bell retention, concurrent arrivals, read isolation and dismissal revisions passed');
// Both sides elect removal. Fail after earlier statements have already run.
await call('party/delete',{id:2},2);
db.exec("CREATE TRIGGER fixture_failure BEFORE UPDATE OF eid ON lentries BEGIN SELECT RAISE(ABORT,'fixture'); END");
const snapshot=()=>['entries','lentries','parties','cuts','dstage'].map(t=>rows('SELECT * FROM '+t));
const before=snapshot(),log=console.error;
try{console.error=()=>{};await call('party/delete',{id:1},1,500)}finally{console.error=log}
assert.deepEqual(snapshot(),before);
db.exec('DROP TRIGGER fixture_failure');
assert.equal((await call('party/delete',{id:1})).purged,1);
assert.deepEqual(snapshot(),[[],before[1].map(e=>({...e,eid:null})),[],[],[]]);
console.log('Atomic purge rollback and retry passed');
db.close();
