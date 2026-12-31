// Synthetic SQLite only. Never import the enlarged-limit probe in the app.
import {db,env,worker} from './sqlite-fixture.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
globalThis.fetch=async()=>{throw Error('blocked')};
const load=async source=>(await import('data:text/javascript;base64,'+Buffer.from(source.replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};')).toString('base64'))).default;
const src=readFileSync(new URL('../worker.js',import.meta.url),'utf8');
const large=await load(src.replace('postingRoom(19999)','postingRoom(500009)').replace('postingRoom(19998)','postingRoom(500008)'));
const one=s=>db.prepare(s).get();
await worker.scheduled({},env,{});
db.exec("INSERT INTO users(ph,name) VALUES('9000000000','A'),('9000000001','B');INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Bank','b',60000)");
db.prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)').run(createHash('sha256').update('fixture').digest('hex'),Date.now(),Date.now());
await large.scheduled({},env,{});
async function post(app,p,b,code=200){
 const r=await app.fetch(new Request('https://fixture.invalid/'+p,{method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(b)}),env,{});
 const t=await r.text();assert.equal(r.status,code,t.slice(0,80));return [JSON.parse(t),Buffer.byteLength(t)];
}
// Time is synthetic, including the per-IP minute window. Keep every limiter active.
// Reuse prepared SQLite statements to avoid timing repeated SQL compilation.
const cache=new Map();
env.DB.prepare=sql=>{
 let st=cache.get(sql);
 const bind=(...args)=>{
  const values=[],query=sql.replace(/\?(\d+)/g,(_,i)=>{values.push(args[i-1]);return '?'});
  const run=()=>{
   if(!st){st=db.prepare(query);cache.set(sql,st)}
   const a=values.length?values:args;
   return st.columns().length?{results:st.all(...a)}:{meta:st.run(...a),results:[]};
  };
  return {run,all:run,first:()=>run().results[0]};
 };
 return {...bind(),bind};
};
let clock=Date.now(),incoming=0,outgoing=0,net=0;
Date.now=()=>clock;
const opts={pageSize:50,ledgerChanges:1,pendingRecovery:1,rev:-1};
await post(worker,'sync',opts);
let start=performance.now();
for(let i=1;i<=Number(process.argv[2]||1000);i++){
 clock+=250;
 const body={date:'2024-02-'+String(1+i%29).padStart(2,'0'),note:'Txn'+String(i).padStart(6,'0'),dir:i%2?'o':'i',amt:i,acc:1,operationId:'synthetic-'+String(i).padStart(22,'0')};
 await post(i<=20000?worker:large,'ledger/add',body);
 if(i%2)outgoing+=i;else incoming+=i;
 net+=i%2?-i:i;
 if([1000,20000,100000,250000,500000].includes(i)){
  const ms=performance.now()-start;
  const full=one("SELECT SUM(CASE WHEN dir='i' THEN amt ELSE -amt END) net,COUNT(*) n FROM lentries WHERE uid=1");
  assert.equal(full.net,net);assert.equal(full.n,i);
  assert.equal(one('SELECT COUNT(*) n FROM receipts WHERE uid=1').n,i);
  assert.equal((await post(large,'ledger/add',body))[0].replayed,true);
  if(i>=20000)await post(worker,'ledger/add',{...body,operationId:'reject-'+body.operationId},400);
  const t=performance.now(),[s,bytes]=await post(worker,'sync',opts),syncMs=performance.now()-t;
  const a=s.ledger.pages[0];assert.equal(a.size,i);assert.equal(a.i,incoming);assert.equal(a.o,outgoing);assert.equal(s.ledger.rows.length,50);
  console.log(JSON.stringify({i,ms,bytes,syncMs,dbBytes:one('PRAGMA page_count').page_count*one('PRAGMA page_size').page_size,incoming,outgoing,net,closing:net+60000}));
 }
}
