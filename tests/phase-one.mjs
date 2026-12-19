// Run with Node 24: node tests/phase-one.mjs. No network or live accounts.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const html=read('index.html');
for(const [,js] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(js);
const parse=vm.runInNewContext('('+html.slice(html.indexOf('function readAmount'),html.indexOf('const fmt=p=>'))+')');
for(const [raw,value] of [['.01',1],['0',0],['1,23,456.78',12345678],['123,456.7',12345670],['999999999.99',99999999999]])
 assert.equal(parse(raw),value);
for(const raw of ['','1,50','100abc','12.34.56','1.005','-1','1e3','1000000000']) assert(Number.isNaN(parse(raw)));
const wa=html.match(/ wa\(\)\{.*?\},\n/)[0];
for(const b of [-5025,0,5025]){
 let text;
 vm.runInNewContext('({'+wa+'}).wa()',{
  V:{pid:1},lk:()=>({ph:'9000000000'}),bal:()=>b,myU:()=>'',nm:()=>'Party',
  fmt:p=>'₹'+Math.abs(p)/100,open:u=>{text=decodeURIComponent(u)}
 });
 assert(text.includes(b<0?'I owe you ₹50.25':b?'₹50.25 is pending':'Our khata is settled.'));
}

// D1-style adapter backed by SQLite, including rollback on failed batches.
const db=new DatabaseSync(':memory:');
function prepare(sql){
 return {bind(...args){
  const run=()=>{
   const values=[];
   const query=sql.replace(/\?(\d+)/g,(_,i)=>{values.push(args[i-1]);return '?'});
   const stmt=db.prepare(query),params=values.length?values:args;
   if(stmt.columns().length)return {results:stmt.all(...params)};
   return {meta:stmt.run(...params),results:[]};
  };
  return {run,all:run,first:()=>run().results[0]};
 },run(){return this.bind().run()},all(){return this.bind().all()},first(){return this.bind().first()}};
}
const env={DB:{prepare,batch(statements){
 db.exec('BEGIN');
 try{const result=statements.map(s=>s.run());db.exec('COMMIT');return result}
 catch(e){db.exec('ROLLBACK');throw e}
}},HUB:{idFromName:String,get:()=>({fetch:async()=>{}})}};
const src=read('worker.js').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};');
const load=async id=>(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64')+'#'+id)).default;
try{
 const worker=await load(1);
 await worker.scheduled({},env,{});
 assert.equal(prepare("SELECT v FROM meta WHERE k='mig'").first().v,'29');
 db.exec("INSERT INTO users(ph,name) VALUES('9000000000','Sample')");
 const now=Date.now();
 prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)').bind(createHash('sha256').update('fixture').digest('hex'),now,now).run();
 const post=async(path,body={},ok=true)=>{
  const response=await worker.fetch(new Request('https://fixture.invalid/'+path,{
   method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(body)
  }),env,{});
  const data=await response.json();
  assert.equal(response.ok,ok,path+' '+JSON.stringify(data));
  assert(response.status<500);
  return data;
 };
 await post('ledger/acc',{act:'add',name:'Bank',kind:'b',amt:0});
 for(const amt of [1.1,null,'123',0,-1,1e11])await post('ledger/add',{amt},false);
 await post('ledger/add',{amt:123,dir:'i'});
 await post('ledger/edit',{id:1,amt:234,dir:'o'});
 assert.equal(prepare('SELECT amt FROM lentries').first().amt,234);
 await post('ledger/del',{id:1});
 await post('ledger/transfer',{from:0,to:1,amt:10000});
 const rows=()=>db.prepare('SELECT * FROM lentries ORDER BY id').all();
 const [a,z]=(await post('sync')).ledger.rows;
 assert(a.transfer_id&&a.transfer_id===z.transfer_id);
 const edit={id:a.id,amt:999,dir:'o',date:'2026-02-01',acc:0};
 await post('ledger/edit',edit,false);
 await post('ledger/del',{id:a.id},false);
 edit.transfer_id=a.transfer_id;
 await post('ledger/edit',{...edit,acc:1},false);
 await post('ledger/edit',{...edit,dir:'i'},false);
 await post('ledger/edit',edit);
 assert.deepEqual(rows().map(e=>[e.amt,e.d,e.dir]),[[999,edit.date,'o'],[999,edit.date,'i']]);
 await post('ledger/del',edit);
 assert.equal(rows().length,0);
 await post('ledger/add',{amt:123,dir:'i',date:'2024-01-01',due:'2024-01-02'});
 await worker.scheduled({},env,{});
 await worker.scheduled({},env,{});
 assert.deepEqual(db.prepare("SELECT amt FROM notes WHERE kind='ldue'").all().map(n=>n.amt),[123]);
 await post('ledger/del',{id:rows()[0].id});
 db.exec("DROP INDEX transfer_leg; ALTER TABLE lentries DROP COLUMN transfer_id; UPDATE meta SET v='28' WHERE k='mig'; INSERT INTO lentries(uid,amt,dir,d,cat) VALUES(1,200,'i','2026-01-01','Transfer')");
 await (await load(2)).scheduled({},env,{});
 assert.equal(rows()[0].transfer_id,null);
 assert.equal(rows()[0].amt,200);
 db.exec("UPDATE meta SET v='28' WHERE k='mig'; ALTER TABLE parties RENAME COLUMN n TO broken");
 await assert.rejects((await load(3)).scheduled({},env,{}),/no such column/);
 assert.equal(prepare("SELECT v FROM meta WHERE k='mig'").first().v,'28');
 console.log('Phase one tests passed');
}catch(e){console.error(e.message);process.exitCode=1}
