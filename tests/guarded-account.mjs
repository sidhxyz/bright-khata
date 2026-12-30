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
const sync=async(extra={})=>(await post(worker,'sync',{rev:-1,pendingRecovery:1,pageSize:50,ledgerChanges:1,...extra}))[0];
const s=await sync();
const body={act:'add',amt:60000,name:'Fixture',kind:'b',od:'2024-01-01',pendingOwner:s.pendingOwner,operationId:'account-add-synthetic',reviewVersion:{rev:s.rev,lv:s.lv}};
await post(worker,'ledger/acc',body);
assert.equal((await post(worker,'ledger/acc',body))[0].replayed,true);
await post(worker,'ledger/acc',{...body,name:'other'},409);
assert.equal(one("SELECT SUM(ob) n FROM laccts WHERE name='Fixture'").n,60000);
const consentHash=createHash('sha256').update(JSON.stringify([s.kds,s.ors,s.sx,s.krs])).digest('hex');
assert.equal((await sync({consentHash})).consentSame,true);
db.exec("INSERT INTO entries(a,b,dir,amt,d,note,st) VALUES('9000000001','9000000000','g',1500,'2024-01-01','Test','a'); INSERT INTO cuts(uid,ph,cut) VALUES(1,'9000000001',1);INSERT INTO oldreq(a,b,at) VALUES('9000000000','9000000001',1)");
assert.equal((await sync({consentHash})).ors.length,1);
const [impact]=await post(worker,'old/preview',{id:1});
assert.deepEqual(Object.keys(impact).sort(),['change','n','rev']);
const accept={id:1,act:'accept',impact};
await post(worker,'old/act',{...accept,impact:{...impact,change:999}},409);
assert.equal(one('SELECT count(*) n FROM cutx').n,0);
await post(worker,'old/act',accept);
assert.equal(one('SELECT count(*) n FROM cutx').n,1);
await post(worker,'old/act',accept,404);
console.log('Durable account receipt, consent digest, private impact and stale acceptance passed');
const status={scope:s.pendingOwner,id:body.operationId,digest:createHash('sha256').update('/ledger/acc '+JSON.stringify(body)).digest('hex')};
assert.equal((await post(worker,'pending/status',status))[0].committed,true);
assert.equal((await post(worker,'pending/status',{...status,digest:'wrong'}))[0].committed,false);
await post(worker,'pending/status',{...status,scope:'other'},409);
