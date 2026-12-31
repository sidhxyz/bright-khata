// Synthetic SQLite only. Run with --expose-gc for approximate heap deltas.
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
const measure=async body=>{
 global.gc?.();const before=process.memoryUsage().heapUsed,t=performance.now();
 const [data,bytes]=await post(worker,'sync',body);
 const ms=performance.now()-t;global.gc?.();
 return [data,bytes,+ms.toFixed(2),process.memoryUsage().heapUsed-before];
};
console.log('rows,legacyBytes,legacyMs,legacyHeapDelta,pageBytes,pageMs,pageHeapDelta,unchangedBytes,changedBytes');
for(const size of [20000,25000,50000,100000]){
 const n=size-one('select count(*) n from lentries').n;
 db.exec("WITH RECURSIVE t(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM t WHERE i<"+n+") INSERT INTO lentries(uid,dir,amt,note,d,acc,expense) SELECT 1,CASE WHEN i%2=0 THEN 'i' ELSE 'o' END,i,'Test '||i,printf('2024-02-%02d',1+i%29),1,CASE WHEN i%5=0 THEN 'Test' END FROM t;UPDATE users SET rev=rev+1 WHERE id=1");
 const [full,...legacy]=await measure({rev:-1,ledgerChanges:1,pendingRecovery:1});
 const [s,...paged]=await measure(options),g=s.ledger;
 assert.equal(full.ledger.rows.length,size);assert.equal(g.rows.length,50);
 assert.equal(g.pages[0].size,size);
 const sum=full.ledger.rows.reduce((v,r)=>v+(r.dir==='i'?r.amt:-r.amt),0);
 assert.equal(g.pages[0].i-g.pages[0].o,sum);
 const all=full.ledger.rows.sort((a,b)=>b.d.localeCompare(a.d)||b.id-a.id);
 assert.deepEqual(g.rows,all.slice(0,50));
 const b={scope:s.pendingOwner,lv:s.lv,cursor:s.cursor,after:g.rows.at(-1)};
 const [choice]=await post(worker,'ledger/categories',{...b,before:Number.MAX_SAFE_INTEGER});
 assert.deepEqual(choice.categories.map(x=>x.dir).sort(),['i','o']);
 assert.ok(choice.categories.every(x=>x.expense==='Test'));
 const page=async body=>(await post(worker,'ledger/page',body))[0].rows;
 assert.deepEqual(await page(b),all.slice(50,100));
 assert.deepEqual(await page({...b,classified:true,after:null}),all.filter(r=>r.expense).slice(0,50));
 await post(worker,'ledger/page',{...b,scope:'other'},409);
 const [,same]=await post(worker,'sync',{...options,rev:s.rev,lv:s.lv});
 db.exec('UPDATE lentries SET amt=amt+1 WHERE id=1;UPDATE users SET rev=rev+1 WHERE id=1');
 await post(worker,'ledger/page',b,409);
 const [changed,bytes]=await post(worker,'sync',{...options,lv:s.lv,cursor:s.cursor});
 assert.equal(changed.ledger.rows.length,50);
 assert.equal(changed.ledger.pages[0].i-changed.ledger.pages[0].o,sum-1);
 console.log([size,...legacy,...paged,same,bytes].join(','));
}
const [head]=await post(worker,'sync',options);
const notesHash=createHash('sha256').update(JSON.stringify(head.notes)).digest('hex');
const [noNotes]=await post(worker,'sync',{...options,lv:head.lv,notesHash});
assert.equal(noNotes.notesSame,true);
assert.equal(noNotes.notes,undefined);
const stale={id:1,reviewVersion:{rev:head.rev-1,lv:head.lv},pendingOwner:head.pendingOwner,expectedLv:head.lv};
await post(worker,'ledger/del',stale,409);
assert.equal(one('SELECT count(*) n FROM lentries').n,100000);
db.exec("INSERT INTO entries(a,b,dir,amt,d,note,st) VALUES('9000000001','9000000000','g',1500,'2024-01-01','Test','a'); INSERT INTO cuts(uid,ph,cut) VALUES(1,'9000000001',1);INSERT INTO oldreq(a,b,at) VALUES('9000000000','9000000001',1)");
const [preview]=await post(worker,'old/preview',{id:1});
assert.equal(preview.n,1);assert.equal(preview.change,-1500);
await post(worker,'old/preview',{id:2},409);
