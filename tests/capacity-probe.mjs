// Synthetic SQLite only. Never import the enlarged-limit probe in the app.
import {db,env,worker} from './sqlite-fixture.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
globalThis.fetch=async()=>{throw Error('blocked')};
const load=async source=>(await import('data:text/javascript;base64,'+Buffer.from(source.replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};')).toString('base64'))).default;
const src=readFileSync(new URL('../worker.js',import.meta.url),'utf8');
const large=await load(src.replace('postingRoom(19999)','postingRoom(119999)').replace('postingRoom(19998)','postingRoom(119998)'));
const one=s=>db.prepare(s).get();
await worker.scheduled({},env,{});
db.exec("INSERT INTO users(ph,name) VALUES('9000000000','A'),('9000000001','B');INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Bank','b',60000)");
db.prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)').run(createHash('sha256').update('fixture').digest('hex'),Date.now(),Date.now());
await large.scheduled({},env,{});
async function post(app,p,b,code=200){
 const r=await app.fetch(new Request('https://fixture.invalid/'+p,{method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(b)}),env,{});
 const t=await r.text();assert.equal(r.status,code,t.slice(0,80));return [JSON.parse(t),Buffer.byteLength(t)];
}
let total=0;
for(const n of [25000,50000,100000]){
 const gap=n-3-one('SELECT count(*) n FROM lentries').n;
 db.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<"+gap+") INSERT INTO lentries(uid,dir,amt,d,acc,note) SELECT 1,'o',101,'2024-12-01',1,'Synthetic '||i FROM n");
 total-=101*gap;
 const body={amt:101,date:'2024-12-01',note:'Synthetic',dir:'i',acc:0,operationId:'probe-incoming-'+n};
 const pair={from:0,to:1,amt:105,out:'Transfer',in:'Transfer',date:body.date,operationId:'probe-transfer-'+n};
 for(const [p,b] of [['ledger/add',body],['ledger/transfer',pair]]){
  assert.match((await post(worker,p,b,400))[0].error,/full/);
  await post(large,p,b);
  assert.ok((await post(large,p,b))[0].replayed);
 }
 total+=101;
 const start=performance.now(),[data,bytes]=await post(worker,'sync',{rev:-1,ledgerChanges:1});
 const ms=performance.now()-start;
 assert.equal(data.ledger.rows.length,n);
 assert.equal(data.ledger.rows.reduce((s,r)=>s+(r.dir==='i'?1:-1)*r.amt,0),total);
 assert.equal(one('SELECT COUNT(*) n FROM ledger_changes').n,512);
 const query="SELECT sum(CASE dir WHEN 'i' THEN amt ELSE -amt END) s FROM lentries WHERE uid=1";
 const t=performance.now();assert.equal(one(query).s,total);
 const elapsed=performance.now()-t;
 const sql='SELECT id,dir,amt,d,note,acc FROM lentries WHERE uid=? AND id<? ORDER BY id DESC LIMIT 50';
 assert.match(db.prepare('EXPLAIN QUERY PLAN '+sql).all(1,n+1).map(x=>x.detail).join(),/lentries_uid/);
 const page=db.prepare(sql);
 let cursor=n+1,count=0,sum=0,firstBytes=0;
 const t0=performance.now();
 while(count<n){
  const batch=page.all(1,cursor);
  if(!count)firstBytes=Buffer.byteLength(JSON.stringify(batch));
  assert.equal(batch.length,50);
  for(const r of batch){assert.equal(r.id,--cursor);sum+=r.dir==='i'?r.amt:-r.amt}
  count+=batch.length;
 }
 assert.equal(sum,total);
 console.log(n,one('PRAGMA page_count').page_count*one('PRAGMA page_size').page_size,bytes,ms.toFixed(2),elapsed.toFixed(2),total,firstBytes,(performance.now()-t0).toFixed(2));
}
