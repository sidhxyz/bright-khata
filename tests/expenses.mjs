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
await post('ledger/edit',{expectedLv:(await sync()).lv,...chai,id,expense:undefined,amt:600});
await check(600,600);
await post('ledger/del',{id});
await check(0,0);
await post('ledger/add',request);
await check(0,0);
await post('ledger/transfer',{out:'Transfer',in:'Transfer',from:1,to:2,amt:500,date:chai.date});
const pair=(await sync()).ledger.rows.filter(e=>e.transfer_id);
assert.equal(pair.length,2);
for(const row of pair){
 await post('ledger/expense',{id:row.id,expense:'Food'},false);
}
for(const acc of [0,2]){
 await post('ledger/add',{...chai,acc,operationId:'expense-account-'+acc});
 const row=(await sync()).ledger.rows.at(-1);
 assert.deepEqual([row.acc,row.dir,row.amt,row.expense],[acc,'o',500,'Food']);
 await post('ledger/edit',{expectedLv:(await sync()).lv,id:row.id,note:row.note,acc,dir:'i',amt:500,date:chai.date});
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

// Income and expenses share ledger rows. Test the same user through independent sync cursors.
db.exec("INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Loan','l',0)");
const loan=prepare("SELECT id FROM laccts WHERE kind='l'").first().id;
const salary={dir:'i',amt:300000,acc:1,note:'Payroll',date:chai.date,expense:'Salary',operationId:'salary-integration-001'};
const baseline=await sync();
const cashflow=s=>s.ledger.rows.reduce((n,e)=>n+(e.dir==='i'?e.amt:-e.amt),0);
const bank=s=>s.ledger.rows.filter(e=>e.acc===1).reduce((n,e)=>n+(e.dir==='i'?e.amt:-e.amt),8988);
async function verifyIncome(delta,classified){
 const s=await sync();
 assert.equal(s.income,true);
 assert.equal(bank(s)-bank(baseline),delta);
 assert.equal(cashflow(s)-cashflow(baseline),delta);
 assert.equal(s.ledger.rows.filter(e=>e.dir==='i'&&e.expense).reduce((n,e)=>n+e.amt,0),classified);
 assert.deepEqual(s.entries,baseline.entries);
 return s.ledger.rows.at(-1);
}
for(const acc of [loan,2])await post('ledger/add',{...salary,acc},false);
await post('ledger/add',salary);
await post('ledger/add',salary);
const pay=await verifyIncome(300000,300000);
const edit={...salary,operationId:undefined,id:pay.id,amt:310000,expense:'Custom pay',original:pay};
await post('ledger/edit',edit);
await post('ledger/edit',edit,false);
await verifyIncome(310000,310000);
await post('ledger/expense',{id:pay.id,dir:'i',previous:'Custom pay',expense:null});
await verifyIncome(310000,0);
const cursor=await sync();
const link={id:pay.id,dir:'i',expense:'Salary'};
for(const e of [...pair,{id:2}])await post('ledger/expense',{...link,id:e.id},false);
await post('ledger/expense',link);
await post('ledger/expense',link,false);
const update=await post('sync',{rev:cursor.rev,lv:cursor.lv});
assert.equal(update.ledger.rows.at(-1).expense,'Salary');
await verifyIncome(310000,310000);
await post('ledger/edit',{expectedLv:(await sync()).lv,...edit,original:undefined,expense:undefined,amt:315000});
await verifyIncome(315000,315000);
await post('ledger/del',{id:pay.id});
await post('ledger/add',salary);
await verifyIncome(0,0);
for(const acc of [loan,2]){
 await post('ledger/add',{...salary,acc,expense:undefined,operationId:'unclassified-credit-'+acc});
 await post('ledger/expense',{...link,id:(await sync()).ledger.rows.at(-1).id},false);
}
console.log('Income lifecycle, duplicate prevention and sync passed');

// Run the extended compatibility matrix in a fresh simulated minute.
const realNow=Date.now;
Date.now=()=>realNow()+120000;
// Existing card credit: classification is metadata, never another posting.
db.exec("UPDATE laccts SET name='HDFC Credit Card' WHERE id=2");
async function recorded(note,acc=2,dir='i'){
 if(!note)prepare("INSERT INTO lentries(uid,dir,acc,note,amt,d) VALUES(1,?,?,'',101,'2026-12-28')").bind(dir,acc).run(); // Historical blank note
 else await post('ledger/add',{dir,acc,note,amt:101,date:'2026-12-28'});
 return prepare('SELECT * FROM lentries WHERE uid=1 ORDER BY id DESC LIMIT 1').first();
}
const cardCredit=await recorded('Cashback');
const cashback={confirmed:true,id:cardCredit.id,dir:'i',expense:'Cashback'};
const financial=async()=>{
 const {ledger,entries}=await sync();
 return {entries,...ledger,rows:ledger.rows.map(({expense,...row})=>row)};
};
const initial=await financial();
const beforeLink=await sync();
await post('ledger/expense',cashback);
await post('ledger/expense',cashback,false);
assert.deepEqual(await financial(),initial);
const incremental=await post('sync',{rev:beforeLink.rev,lv:beforeLink.lv});
assert.equal(incremental.ledger.rows.at(-1).expense,'Cashback');
await post('ledger/edit',{...cashback,note:'Cashback',amt:101,date:cardCredit.d,acc:2,original:incremental.ledger.rows.at(-1)});
await post('ledger/expense',{...cashback,expense:null,previous:'Cashback'});
assert.deepEqual(await financial(),initial);
// Free text is never evidence of eligibility. Test both directions, including
// blank notes, categories, Khata-linked rows, and arbitrary payment descriptions.
for(const dir of ['i','o'])for(const note of ['','Cashback','Rewards','Refund','Credit card repayment','Loan repayment','Self transfer','Other']){
 const row=await recorded(note,2,dir);
 assert.equal(row.expense,null);
 if(note==='Other')prepare("UPDATE lentries SET cat='Other',eid=123 WHERE id=?").bind(row.id).run();
 const snapshot=await financial(),body={dir,id:row.id,expense:'Others'};
 const supported=dir==='o'&&!['Credit card repayment','Loan repayment','Self transfer'].includes(note);
 await post('ledger/expense',body,supported);
 if(supported){
  await post('ledger/expense',body,false);
  await post('ledger/expense',{...body,expense:null,previous:'Others'});
 }
 await post('ledger/expense',{...body,confirmed:false},false);
 await post('ledger/expense',{...body,confirmed:null},false);
 await post('ledger/expense',{...body,confirmed:'true'},false);
 await post('ledger/expense',{...body,confirmed:true,dir:dir==='i'?'o':'i'},false);
 await post('ledger/expense',{...body,confirmed:true});
 await post('ledger/expense',{...body,confirmed:true},false);
 await post('ledger/expense',{...body,previous:'Others',expense:'Custom'});
 assert.equal(prepare('SELECT expense FROM lentries WHERE id=?').bind(row.id).first().expense,'Custom');
 await post('ledger/expense',{...body,previous:'Custom',expense:null});
 assert.deepEqual(await financial(),snapshot);
}
for(const [note,acc,dir] of [['Cashback',0,'i'],['Gift',1,'i'],['Food',0,'o'],['Taxi',1,'o']]){
 const row=await recorded(note,acc,dir),snapshot=await financial();
 await post('ledger/expense',{id:row.id,dir,expense:note});
 assert.deepEqual(await financial(),snapshot);
}
const pending=await recorded('Pending');
prepare('UPDATE lentries SET pend=1 WHERE id=?').bind(pending.id).run();
await post('ledger/expense',{...cashback,id:pending.id},false);
await post('ledger/expense',{...cashback,id:2},false);
await post('ledger/expense',{...cashback,id:(await recorded('Loan',loan)).id},false);
db.exec("INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Second card','c',0)");
const to=prepare('SELECT max(id) AS id FROM laccts').first().id;
const date='2026-12-28',amt=101;
const tag=e=>({id:e.id,dir:e.dir,expense:'Others',confirmed:true});
const untag=e=>({...tag(e),confirmed:false,previous:'Others',expense:null});
async function onlyOne(a,b){
 const snapshot=await financial();
 for(const e of [a,b])await post('ledger/expense',{id:e.id,dir:e.dir,expense:'Food'},false);
 await post('ledger/expense',tag(a));
 await post('ledger/expense',tag(b),false);
 await post('ledger/expense',untag(a));
 await post('ledger/expense',tag(b));
 await post('ledger/expense',tag(a),false);
 await post('ledger/expense',untag(b));
 assert.deepEqual(await financial(),snapshot);
}
await post('ledger/transfer',{out:'Transfer',in:'Transfer',from:2,to,date,amt});
await onlyOne(...(await sync()).ledger.rows.slice(-2));
const a=await recorded('Old',2,'o'),b=await recorded('Old',to,'i');
prepare("UPDATE lentries SET cat='Transfer' WHERE id IN (?,?)").bind(a.id,b.id).run();
const pairing={id:a.id,other:b.id,from:2,to,date,amt};
await post('ledger/expense',{id:a.id,dir:'o',expense:'Food'},false);
await post('ledger/expense',tag(a));await post('ledger/expense',tag(b));
await post('ledger/link-transfer',pairing,false);
await post('ledger/expense',untag(b));
await post('ledger/link-transfer',pairing);
await post('ledger/expense',tag(b),false);
await post('ledger/expense',untag(a));
await onlyOne(a,b);
console.log('Manual card classification, confirmations, transfer pairing and removal passed');
Date.now=realNow;

// Independent test-only view. Principal is supplied by the synthetic loan
// schedule, never guessed from a label, memo or the direction of money.
function economicSavings(postings,principal=new Map()){
 let net=0;
 for(const row of postings){
  if(row.pend||!row.expense||row.transfer_id)continue;
  const capital=principal.get(row.id)??0;
  assert(Number.isSafeInteger(capital)&&capital>=0&&capital<=row.amt);
  net+=(row.dir==='i'?1:-1)*(row.amt-capital);
 }
 return net;
}
for(const [fromAccount,toAccount,manual] of [[1,2,12345],[2,1,-12345]]){
 await post('ledger/transfer',{out:'Transfer',in:'Transfer',from:fromAccount,to:toAccount,date,amt:12345});
 const both=(await sync()).ledger.rows.slice(-2);
 assert(both[0].transfer_id&&both[0].transfer_id===both[1].transfer_id);
 const leg=both.find(r=>r.acc===2);
 await post('ledger/expense',tag(leg));
 const tagged=(await sync()).ledger.rows.filter(r=>r.transfer_id===leg.transfer_id);
 assert.equal(tagged.length,2);
 assert.equal(tagged.reduce((n,r)=>n+(r.expense?(r.dir==='i'?r.amt:-r.amt):0),0),manual);
 assert.equal(economicSavings(tagged),0);
}
const principalCase=[
 {id:1,amt:50000,dir:'i',expense:'Salary'},
 {id:2,amt:10200,dir:'o',expense:'Payment'},
 {id:3,amt:7000,dir:'i',expense:'Principal returned'},
 {id:4,amt:1000,dir:'o',expense:'Food'}
];
assert.equal(economicSavings(principalCase,new Map([[2,10000],[3,7000]])),48800);
assert.throws(()=>economicSavings(principalCase,new Map([[2,10201]])));
console.log('Manual transfer tags preserved, matched flows and principal excluded only in reference');
