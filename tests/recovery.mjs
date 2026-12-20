// Node 24. Synthetic in-memory SQLite only. No external calls.
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import vm from 'node:vm';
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
const worker=(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'))).default;
const post=async(path,body,ok=true)=>{
 const response=await worker.fetch(new Request('https://fixture.invalid/'+path,{
  method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(body)
 }),env,{});
 const data=await response.json();
 assert.equal(response.ok,ok,path+' '+JSON.stringify(data));assert(response.status<500);
 return data;
};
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
const before=image();
db.exec("CREATE TRIGGER fail_save BEFORE INSERT ON khbin BEGIN SELECT RAISE(ABORT,'no space'); END;");
await accept(false);assert.deepEqual(image(),before);assert.equal(all('SELECT id FROM khdel').length,1);
db.exec('DROP TRIGGER fail_save;');
db.exec("CREATE TRIGGER fail_purge BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT,'busy'); END;");
await accept(false);assert.deepEqual(image(),before);assert.equal(all('SELECT id FROM khbin').length,0);
db.exec('DROP TRIGGER fail_purge;');
await accept();
const bin=(await admin('binlist')).rows;
assert.equal(bin.length,1);assert.equal(bin[0].n,2);
assert.deepEqual(image().lentries.map(e=>e.id),[3,4]);assert.deepEqual(image().entries.map(e=>e.id),[3]);
const deleted=image();
db.exec("CREATE TRIGGER fail_restore BEFORE INSERT ON lentries BEGIN SELECT RAISE(ABORT,'conflict'); END;");
await restore(1,false);assert.deepEqual(image(),deleted);assert.equal((await admin('binlist')).rows.length,1);
db.exec('DROP TRIGGER fail_restore;');
db.exec('UPDATE laccts SET uid=2 WHERE id=1;');await restore(1,false);
db.exec('UPDATE laccts SET uid=1 WHERE id=1;');assert.deepEqual(image(),deleted);
db.exec("INSERT INTO entries(id,a,b,amt,dir,d,st) VALUES(2,'9000000002','9000000003',111,'g','2024-06-01','a')");
const conflict=image();await restore(1,false);assert.deepEqual(image(),conflict);db.exec('DELETE FROM entries WHERE id=2');
const repeated=await Promise.all([restore(1),restore(1)]);
assert.equal(repeated.filter(r=>r.replayed).length,1);
assert.deepEqual(image(),before);
assert.equal((await restore(1)).replayed,1);
assert.deepEqual(image(),before);assert.equal((await admin('binlist')).rows.length,0);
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
db.close();
console.log('Atomic archive, linked restore, retry, conflicts, legacy, retention and pagination passed');
