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
db.exec("WITH RECURSIVE t(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM t WHERE i<2051) INSERT INTO lentries(uid,dir,amt,note,d,acc,due,pend) SELECT 1,CASE WHEN i%2 THEN 'i' ELSE 'o' END,12345678,CASE WHEN i%2 THEN 'TÉA' ELSE 'Payment' END,'2024-02-29',1,'2099-03-01',i=1 FROM t");
const [s]=await post(worker,'sync',{pageSize:50,ledgerChanges:1,pendingRecovery:1,rev:-1});
const b={scope:s.pendingOwner,lv:s.lv,cursor:s.cursor},run=async(filter,after,p='query')=>(await post(worker,'ledger/'+p,{...b,filter:{type:'all',...filter},after}))[0];
const first=await run({query:'téa',from:'2024-02-29',to:'2024-02-29'});
assert.equal(first.stats.n,1026);assert.equal(first.stats.net,1025*12345678);assert.equal(first.rows.length,50);
for(const query of ['₹1,23,456.78','123456.78','29 Feb 2024','Bank'])assert.equal((await run({query})).stats.n,2051,query);
assert.equal((await run({type:'n'})).stats.net,0);
assert.equal((await run({type:'o'})).stats.n,1025);
assert.equal((await run({due:true},first.rows.at(-1))).rows.length,50);
const ids=[];let last;
do{const {rows}=await run({},last,'export');if(!rows.length)break;ids.push(...rows.map(r=>r.id));last=rows.at(-1)}while(true);
assert.deepEqual(ids,Array.from({length:2050},(_,i)=>i+2));
await post(worker,'ledger/query',{...b,scope:'x'},409);
db.exec('UPDATE lentries SET amt=101 WHERE id=1');
await post(worker,'ledger/export',{...b,after:last},409);
console.log('Search, exact totals, date, direction, ownership, export and cursor conflict passed');
const opts={pageSize:50,ledgerChanges:1,pendingRecovery:1,rev:-1};
const [base]=await post(worker,'sync',opts);
const linkHash=createHash('sha256').update(JSON.stringify(base.links)).digest('hex');
const reuse={...opts,linkHash,reuseRows:base.pendingOwner,lv:base.lv,cursor:base.cursor};
db.exec("UPDATE laccts SET name='New bank' WHERE id=1");
const [metadata]=await post(worker,'sync',reuse);
assert.equal(metadata.linksSame,true);
assert.equal(metadata.ledger.reuseRows,true);
assert.equal(metadata.ledger.rows,undefined);
assert.equal(metadata.ledger.accts[0].name,'New bank');
db.exec("UPDATE lentries SET amt=106 WHERE id=2");
const [changed]=await post(worker,'sync',reuse);
assert.equal(changed.ledger.rows.length,50);
assert.equal(changed.ledger.pages[0].o,1024*12345678+106);

// Opt-in export includes pending rows but the net and running cash stay posted-only.
const report=async(filter={},after)=> (await post(worker,'ledger/export',{
 scope:base.pendingOwner,lv:changed.lv,cursor:changed.cursor,pendingSection:1,filter:{type:'all',...filter},after
}))[0];
const page=await report();
assert.equal(page.pendingSection,1);
assert.equal(page.stats.n,2051);
assert.equal(page.stats.net,12345678-106);
assert.equal(page.rows.length,1000);
assert.equal(page.rows[0].pend,1);
assert.equal((await report({},page.rows.at(-1))).rows[0].id,1001);
assert.equal((await report({type:'n'})).stats.net,0);
assert.equal((await report({query:'téa',due:true,type:'n'})).stats.n,1);
assert.equal((await report({type:'o'})).stats.n,1025);
db.exec("UPDATE lentries SET amt=14400,note='Review144',acc=0 WHERE id=1");
const syncReport=async()=>{
 const [data]=await post(worker,'sync',opts);
 const [r]=await post(worker,'ledger/export',{scope:data.pendingOwner,lv:data.lv,cursor:data.cursor,pendingSection:1,filter:{type:'all',query:'Review144'}});
 return [data.ledger.pages,r];
};
const [before,unassigned]=await syncReport();
assert.equal(unassigned.stats.net,0);
assert.equal(unassigned.rows[0].amt,14400);
for(const expected of [1,0]){
 const [saved]=await post(worker,'ledger/assign',{ids:[1,1],acc:1});
 assert.equal(saved.updated,expected);
}
const [after,assigned]=await syncReport();
assert.equal(assigned.stats.net,14400);
assert.equal(assigned.rows.length,1);
assert.equal(assigned.rows[0].pend,0);
const sum=(p,k)=>p.reduce((n,a)=>n+a[k],0);
assert.equal(sum(after,'i')-sum(before,'i'),14400);
assert.equal(sum(after,'income'),sum(before,'income'));
console.log('Pending export, assignment, repeat assignment and unchanged personal income passed');
