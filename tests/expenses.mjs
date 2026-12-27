// Run on Node 24 with the same D1 adapter as the recovery suite.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {db,prepare,env,worker,post} from './sqlite-fixture.mjs';
await worker.scheduled({},env,{});
db.exec(`
 INSERT INTO users(ph,name) VALUES('9000000000','Owner'),('9000000001','Other');
 INSERT INTO ledgers(uid,ob) VALUES(1,4374998);
 INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Slice Saving Account','b',8988),(1,'Card','c',-122530);
 INSERT INTO lentries(uid,dir,amt,d,acc) VALUES(1,'o',4343107,'2026-01-01',0),(2,'o',500,'2026-01-02',0);
`);
const now=Date.now();
prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)').bind(createHash('sha256').update('fixture').digest('hex'),now,now).run();
const sync=()=>post('sync',{rev:0});
const before=await sync();
async function check(delta,classified){
 const state=await sync(),{rows,open,accts}=state.ledger;
 assert.deepEqual(state.entries,before.entries);
 assert.equal(rows.length,delta?2:1);
 const out=rows.reduce((n,e)=>n+e.amt,0);
 const bank=accts.find(a=>a.id===1).ob-rows.filter(e=>e.acc===1).reduce((n,e)=>n+e.amt,0);
 const balance=open+8988-out;
 assert.deepEqual([bank,balance,out,balance-122530,rows.filter(e=>e.expense).reduce((n,e)=>n+e.amt,0)],
  [8988-delta,40879-delta,4343107+delta,-81651-delta,classified]);
 return rows.at(-1).id;
}
await check(0,0);
const chai={dir:'o',date:'2026-02-02',acc:1,amt:500,note:'Chai',expense:'Food'};
const request={...chai,operationId:'expense-integration-001'};
await post('ledger/add',request);
await post('ledger/add',request);
await post('ledger/add',{...request,amt:501},false);
const id=await check(500,500);
const copy={id,expense:'Food'};
await post('ledger/expense',{id:2,expense:'Food'},false);
await post('ledger/expense',{id,expense:null,previous:'Food'});
await check(500,0);
const removed=await sync();
await post('ledger/expense',copy);
const device=await post('sync',{rev:removed.rev,lv:removed.lv});
assert.notEqual(device.lv,removed.lv);
assert.equal(device.ledger.rows.find(e=>e.id===id).expense,'Food');
await post('ledger/expense',copy,false);
await check(500,500);
const original=(await sync()).ledger.rows.find(e=>e.id===id);
await post('ledger/edit',{...chai,id,amt:750,expense:'Tea',original});
await post('ledger/edit',{...chai,id,amt:900,original},false);
await check(750,750);
await post('ledger/edit',{...chai,id,expense:undefined,amt:600});
await check(600,600);
await post('ledger/del',{id});
await check(0,0);
await post('ledger/add',request);
await check(0,0);
await post('ledger/transfer',{from:1,to:2,amt:500,date:chai.date});
const pair=(await sync()).ledger.rows.filter(e=>e.transfer_id);
assert.equal(pair.length,2);
for(const row of pair){
 await post('ledger/expense',{id:row.id,expense:'Food'},false);
}
for(const acc of [0,2]){
 await post('ledger/add',{...chai,acc,operationId:'expense-account-'+acc});
 const row=(await sync()).ledger.rows.at(-1);
 assert.deepEqual([row.acc,row.dir,row.amt,row.expense],[acc,'o',500,'Food']);
 await post('ledger/edit',{id:row.id,acc,dir:'i',amt:500,date:chai.date});
 assert.equal((await sync()).ledger.rows.at(-1).expense,null);
 await post('ledger/expense',{id:row.id,expense:'Food'},false);
}
// Simulate removal between the ownership lookup and the atomic receipt batch.
db.exec("INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Temporary','b',0)");
const prepareStatement=env.DB.prepare;
env.DB.prepare=sql=>{
 if(sql.startsWith('INSERT INTO lentries('))db.exec('DELETE FROM laccts WHERE id=3');
 return prepareStatement(sql);
};
try{
 await post('ledger/add',{...chai,acc:3,operationId:'concurrent-removal-1'},false);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lentries WHERE acc=3').get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM receipts WHERE op='concurrent-removal-1'").get().n,0);
}finally{env.DB.prepare=prepareStatement}
console.log('Expense lifecycle, privacy, card transfers and retries passed');
