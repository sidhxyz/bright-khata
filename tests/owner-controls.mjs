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
// No fixture data was taken from live accounts.
const get=(more={},uid=1)=>ok('sync',{rev:-1,ledgerChanges:1,...more},uid);
const date='2024-02-29',future='2099-12-31';
const input={dir:'o',note:'Bus',amt:101,date,acc:1,due:future};
for(const note of [null,'','   ','\t',123]){
 assert.equal((await call('ledger/add',{...input,note})).status,400);
 assert.equal((await call('entry',{...input,dir:'g',phone:b,lacc:1,note})).status,400);
}
for(const path of ['ledger/add','ledger/transfer','ledger/open','entry'])
 assert.match((await call(path,{...input,lacc:1,date:future})).error,/future/);
assert.equal((await call('ledger/acc',{act:'add',kind:'b',name:'Test',amt:100,od:future})).status,400);
for(const kind of ['b','c','l']){
 await ok('ledger/acc',{act:'add',name:'Opening '+kind,kind,amt:60000,od:date});
 const account=(await get()).ledger.accts.at(-1);
 assert.equal(account.od,date);
 await ok('ledger/acc',{act:'edit',id:account.id,name:account.name,kind,amt:account.ob});
 assert.equal((await get()).ledger.accts.at(-1).od,date);
}
assert.equal((await get()).ledger.accts[0].od,null);
await ok('profile',{name:'A',upi:'test@bank'});
db.exec("INSERT OR IGNORE INTO parties(uid,ph) VALUES (2,'9000000000'),(3,'9000000000')");
const sees=async uid=>(await get({},uid)).links.find(l=>l.ph===a).u;
assert.equal(await sees(2),'test@bank');
const pid=(await get()).links.find(l=>l.ph===b).id;
await ok('profile/visibility',{id:pid,visible:false});
assert.equal(await sees(2),null);assert.equal(await sees(3),'test@bank');
assert.equal((await call('profile/visibility',{id:pid,visible:true},2)).status,400);
await ok('profile/visibility',{id:pid,visible:true});assert.equal(await sees(2),'test@bank');
const start=await get();
const follow=j=>get({rev:j.rev,lv:j.lv,cursor:j.cursor});
await ok('ledger/add',input);
const first=await follow(start),id=first.ledger.rows[0].id;
assert.equal(first.patch.changes.length,1);
assert.equal(first.ledger.rows[0].expense,null);
await ok('ledger/revise',{...input,id,amt:111,expectedLv:first.lv});
const second=await follow(first);
assert.equal(second.ledger.rows[0].amt,111);
const history=(await ok('history',{id})).history;
assert.equal(history.length,1);
assert.equal(JSON.parse(history[0].prior).amt,101);
assert.equal(JSON.parse(history[0].current).amt,111);
assert.equal(history[0].editor,'You');
assert.deepEqual((await ok('history',{id},2)).history,[]);
assert.equal((await call('ledger/del',{id,expectedLv:first.lv})).status,400);
assert.equal((await get()).ledger.rows[0].amt,111);
await ok('ledger/del',{id,expectedLv:second.lv});
const last=await follow(second);
assert.equal(last.patch.count,0);
assert.equal(last.patch.changes[0].lid,id);
assert.equal(last.ledger.rows.length,0);
assert.equal(one('SELECT COUNT(*) n FROM edit_log').n,1);
await ok('ledger/transfer',{date,from:0,to:1,amt:300,in:'Transfer',out:'Transfer'});
const pair=await get();
assert.equal(pair.ledger.rows.length,2);
const leg=pair.ledger.rows[0];
await ok('ledger/del',{id:leg.id,transfer_id:leg.transfer_id,expectedLv:pair.lv});
assert.equal((await get()).ledger.rows.length,0);
console.log('Owner controls, privacy, edit log, dates, full and incremental snapshots passed');
await ok('entry',{lacc:1,phone:b,amt:100,dir:'g',note:'Bus',date});
const shared=one('SELECT id FROM entries').id;
const original={amt:100,note:'Bus',d:date,due:'',kh:''};
await ok('entry/edit',{id:shared,amt:102,date,note:'Taxi',original});
for(const [uid,editor] of [[1,'You'],[2,'Party']]){
 const changes=(await ok('history',{id:shared,shared:true},uid)).history;
 assert.equal(changes.length,1);assert.equal(changes[0].editor,editor);
 assert.equal(JSON.parse(changes[0].current).note,'Taxi');
 assert(!('acc' in JSON.parse(changes[0].current)));
}
assert.deepEqual((await ok('history',{id:shared,shared:true},3)).history,[]);
assert.equal(one('SELECT count(*) n FROM edit_actor').n,0);
db.prepare('INSERT INTO cuts(uid,ph,cut) VALUES(?,?,?)').run(2,a,shared);
assert.deepEqual((await ok('history',{id:shared,shared:true},2)).history,[]);
db.close();
