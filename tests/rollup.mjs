// Isolated SQLite. Pass 500000 to exercise all checkpoints.
import {db,env,worker} from './sqlite-fixture.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
globalThis.fetch=async()=>{throw Error('blocked')};
const one=s=>db.prepare(s).get();
await worker.scheduled({},env,{});
db.exec("INSERT INTO users(ph,name) VALUES('9000000000','A'),('9000000001','B');INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Bank','b',60000)");
db.prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)').run(createHash('sha256').update('fixture').digest('hex'),Date.now(),Date.now());
async function post(app,p,b,code=200){
 const r=await app.fetch(new Request('https://fixture.invalid/'+p,{method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(b)}),env,{});
 const t=await r.text();assert.equal(r.status,code,t.slice(0,80));return [JSON.parse(t),Buffer.byteLength(t)];
}
const options={rev:-1,pendingRecovery:1,pageSize:50,ledgerChanges:1};
const sync=async()=>(await post(worker,'sync',options))[0];
const expected=()=>db.prepare(`SELECT acc,count(*) size,sum(pend=0) n,
 sum(i) i,sum(o) o,sum(tag) tags,sum(i*tag) income,sum(o*tag) spent,
 MAX(CASE WHEN pend=0 THEN d||'|'||printf('%010d',id) END) last
 FROM (SELECT *,amt*(pend=0 AND dir='i') i,amt*(pend=0 AND dir='o') o,
 COALESCE(expense<>'',0)*(pend=0) tag FROM lentries WHERE uid=1) GROUP BY acc ORDER BY acc`).all();
const actual=()=>db.prepare('SELECT acc,size,n,i,o,tags,income,spent,last FROM ledger_rollup WHERE uid=1 AND size>0 ORDER BY acc').all();
let previous=0,editCount=0;
for(const n of [100000,250000,500000]){
 if(n>Number(process.argv[2]||100000))break;
 db.exec(`WITH RECURSIVE g(i) AS (SELECT ${previous+1} UNION ALL SELECT i+1 FROM g WHERE i<${n})
 INSERT INTO lentries(uid,dir,amt,note,d,acc,pend,expense)
 SELECT 1,CASE WHEN i%2 THEN 'o' ELSE 'i' END,i,'test',printf('2024-02-%02d',1+i%29),i%3=1,i%7=0,CASE WHEN i%5=0 THEN 'Food' END FROM g`);
 if(!previous){
  db.exec("CREATE TRIGGER stop_seed BEFORE INSERT ON ledger_rollup WHEN NEW.acc=1 BEGIN SELECT RAISE(ABORT,'interrupt'); END");
  const log=console.error;
  try{console.error=()=>{};await post(worker,'sync',options,500)}finally{console.error=log}
  assert.equal(one('SELECT COUNT(*) n FROM ledger_rollup').n,0);
  assert.equal(one('SELECT COUNT(*) n FROM lentries').n,n);
  db.exec('DROP TRIGGER stop_seed');
 }
 previous=n;
 const s=await sync(),now=performance.now(),ref=expected(),scan=performance.now()-now;
 const t=performance.now();assert.deepEqual(actual(),ref);const materialized=performance.now()-t;
 assert.deepEqual(s.ledger.pages,JSON.parse(JSON.stringify(ref)));
 const version=s.lv;
 for(let i=1;i<=52;i++){
  const lv=one('SELECT lv FROM users WHERE id=1').lv;
  await post(worker,'ledger/edit',{id:1,expectedLv:lv,note:'revised '+i,acc:i%2,dir:'o',amt:i+1,date:i%2?'2024-01-01':'2024-12-31'});
 }
 await post(worker,'ledger/edit',{id:1,expectedLv:version,note:'stale',acc:0,dir:'o',amt:10,date:'2024-01-01'},409);
 editCount+=52;
 const edits=[];
 let before;
 for(;;){
  const [h]=await post(worker,'history',{id:1,before});
  assert.ok(h.history.length<=50);
  edits.push(...h.history);
  if(!h.more)break;
  assert.equal(h.history.length,50);
  before=h.history.at(-1).id;
 }
 assert.equal(edits.length,editCount);
 assert.equal(new Set(edits.map(h=>h.id)).size,editCount);
 for(const [i,h] of edits.entries()){
  const current=typeof h.current==='string'?JSON.parse(h.current):h.current;
  assert.equal(current.amt,53-i%52);
 }
 assert.deepEqual(actual(),expected());
 const old=one('SELECT MAX(id) id FROM lentries WHERE uid=1').id;
 db.exec('BEGIN;UPDATE lentries SET uid=2 WHERE id=3;DELETE FROM lentries WHERE id='+old);
 assert.deepEqual(actual(),expected());db.exec('ROLLBACK');
 assert.deepEqual(actual(),expected());
 console.log({n,scan,materialized});
}
