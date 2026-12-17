import { DatabaseSync } from 'node:sqlite';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
const source=readFileSync(new URL('../worker.js',import.meta.url),'utf8');
const app=readFileSync(new URL('../index.html',import.meta.url),'utf8');
async function suite(source,app,DatabaseSync,assert,crypto){
 const db=new DatabaseSync(':memory:');
 const q={prepare(sql){
    let params=[];
    function run(){
      const st=db.prepare(sql);
      const args=/\?1\b/.test(sql)?[Object.fromEntries(params.map((v,i)=>['?'+(i+1),v]))]:params;
      if(params.length>100)throw Error('D1 binding limit');
      const results=st.all(...args),meta=db.prepare('select changes() changes,last_insert_rowid() last_row_id').get();
      return {results,meta};
    }
    return {bind(...args){params=args;return this},run,all:run,first(){return run().results[0]}};
 },async batch(stmts){db.exec('BEGIN');try{const out=stmts.map(st=>st.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
 const background=[];
 const code=source.replace("import {waitUntil} from 'cloudflare:workers';",'').replace('export default','const handler=').replace('export class','class');
 const env={DB:q,HUB:{idFromName:x=>x,get:()=>({fetch:async()=>null})}};
 class TestClock extends Date{static now(){return Date.parse('2026-12-15T08:00:00Z')}}
 const w=new Function('Date','crypto','waitUntil','fetch',code+'\nreturn {init,main,handler,th,acctDueCheck,khPurge,restoreArchive,ensureSchema}')(TestClock,crypto,p=>background.push(p),()=>{throw Error('network disabled')});
 await w.init(q,env);
 const get=(s,...a)=>db.prepare(s).get(...a);
 const write=(s,...a)=>db.prepare(s).run(...a);
 const phoneA='9000000001',phoneB='9000000002',phoneC='9000000003';
 for(const ph of [phoneA,phoneB,phoneC]){
   const id=write("INSERT INTO users(ph,name,salt,pw) VALUES(?,?,?,?)",ph,'Test','fixture','unused').lastInsertRowid;
   write("INSERT INTO sess VALUES(?,?,?,?,?)",await w.th(ph),id,Date.now(),Date.now(),'test');
 }
 async function call(path,b={},user=phoneA){
    const res=await w.main(new Request('https://example.invalid'+path,{method:'POST',headers:{authorization:'Bearer '+user},body:JSON.stringify(b)}),env,{});
    return {status:res.status,...await res.json()};
 }
 const rid=()=>crypto.randomUUID(),entry={rid:rid(),phone:phoneB,date:'2026-12-16',amt:100000,dir:'g',lacc:0};
 assert.equal((await call('/entry',entry)).status,200);
 assert.equal((await call('/entry',entry)).replay,1);
 assert.equal((await call('/entry',{...entry,amt:120})).status,409);
 assert.equal((await call('/entry',{...entry,rid:rid(),date:'2026-02-31'})).status,400);
 assert.equal((await call('/entry',{...entry,rid:rid(),dir:'r',phone:phoneA},phoneB)).similar,1);
 assert.equal(get('select count(*) n from entries').n,1);
 assert.equal(get('select count(*) n from lentries').n,2);
 const another={...entry,rid:rid(),confirmed:true};
 assert.equal((await call('/entry',another)).status,200);
 const view=await call('/sync',{rev:-1});
 assert.equal(view.entries.length,2);
 assert.equal(view.ledger.rows.length,2);
 const bank={act:'add',name:'test bank',amt:10000,rid:rid()};
 assert.equal((await call('/ledger/acc',bank)).status,200);
 assert.equal((await call('/ledger/acc',bank)).replay,1);
 const transfer={rid:rid(),from:0,to:1,amt:1000,date:'2026-12-17'};
 assert.equal((await call('/ledger/transfer',transfer)).status,200);
 assert.equal((await call('/ledger/transfer',transfer)).replay,1);
 const id=get("SELECT id FROM lentries WHERE xfer IS NOT NULL").id;
 assert.equal((await call('/ledger/edit',{id,amt:500})).status,404);
 assert.equal((await call('/ledger/del',{id})).status,409);
 assert.equal((await call('/ledger/del',{id,pair:transfer.rid})).status,200);
 assert.equal(get("SELECT count(*) n FROM lentries WHERE xfer IS NOT NULL").n,0);
 const newrow={rid:rid(),dir:'i',amt:200,date:'2026-12-17'};
 assert.equal((await call('/ledger/add',newrow)).status,200);
 assert.equal((await call('/ledger/add',newrow)).replay,1);
 await w.handler.scheduled({},env,{});
 const original=get("SELECT count(*) n FROM lentries WHERE eid IS NOT NULL").n;
 await w.khPurge(q,phoneA,phoneB,'Personal');
 const snapshot=get('select * from khbin');
 assert.equal(get('select count(*) n from entries').n,0);
 assert.equal(JSON.parse(snapshot.ent).ledger.length,original);
 write("INSERT INTO lentries(id,uid,dir,amt,d) VALUES(1,1,'o',10,'2026-12-17')");
 await assert.rejects(w.restoreArchive(q,snapshot));
 assert.equal(get('select count(*) n from entries').n,0);
 assert.equal(get('select count(*) n from khbin').n,1);
 write('delete from lentries where id=1');
 await w.restoreArchive(q,snapshot);
 assert.equal(get("SELECT count(*) n FROM lentries WHERE eid IS NOT NULL").n,original);
 await assert.rejects(w.restoreArchive(q,snapshot));
 assert.equal(get('select count(*) n from entries').n,2);
 db.exec("CREATE TRIGGER stop_backup BEFORE INSERT ON khbin BEGIN SELECT RAISE(ABORT,'test'); END");
 await assert.rejects(w.khPurge(q,phoneA,phoneB,'Personal'));
 assert.equal(get('select count(*) n from entries').n,2);
 db.exec('DROP TRIGGER stop_backup');
 const sourceID=get('SELECT id FROM lentries WHERE eid IS NULL AND uid=1').id;
 const copy={...entry,rid:rid(),sourceLedger:sourceID,lacc:undefined,amt:200,date:'2026-12-17',dir:'r'};
 assert.equal((await call('/entry',copy)).status,200);
 assert.equal((await call('/entry',{...copy,rid:rid()})).status,409);
 assert.equal((await call('/party',{phone:phoneC,name:'C'})).status,200);
 assert.equal((await call('/entry/move',{id:1,target:phoneC})).pending,true);
 assert.equal(get("select count(*) n from entries where b=?",phoneC).n,0);
 assert.equal((await call('/entry/act',{id:1,act:'delete',ok:1},phoneB)).status,200);
 assert.equal(get("select count(*) n from entries where b=?",phoneC).n,1);
 assert.equal(get("select count(*) n from entries where id=1").n,0);
 assert.equal(get("SELECT count(*) n FROM lentries WHERE eid=(select id from entries where b=?)",phoneC).n,2);
 assert.equal((await call('/entry/move',{id:2,target:phoneC})).pending,true);
 await call('/entry/act',{id:2,act:'keep'},phoneB);
 assert.equal(get("select count(*) n from pending_moves").n,0);
 assert.equal(get("select count(*) n from entries where b=?",phoneC).n,1);
 for(let i=0;i<120;i++)write("INSERT INTO lentries(uid,dir,amt,d,pend) VALUES(1,'i',50,'2026-12-17',1)");
 const ids=db.prepare('select id from lentries where uid=1 and pend=1').all().map(a=>a.id);
 assert.equal((await call('/ledger/assign',{ids,acc:1})).status,200);
 assert.equal(get('select count(*) n from lentries where uid=1 and pend=1').n,0);
 // Run application code with synthetic data, an in-memory DOM and no network.
 const scripts=[...app.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
 for(const source of scripts)new Function(source);
 const script=scripts.find(s=>s.includes('function mergeE('));
 const el=()=>({appendChild:o=>{throw Error(o.innerHTML)},value:'',style:{},classList:{add(){},remove(){},toggle(){}},querySelector:()=>null,innerHTML:'',hidden:true,addEventListener(){}});
 const nodes={},find=k=>nodes[k]??=el();
 const browser={navigator:{onLine:true,userAgent:'fixture'},location:{href:'https://example.invalid/'},history:{state:{},pushState(){},replaceState(){},back(){}},document:{getElementById:find,head:{appendChild(){}},addEventListener(){},querySelector:find,querySelectorAll:()=>[],body:el(),createElement:()=>({addEventListener(){},getContext:()=>({measureText:()=>({width:40}),fillText(){}}),toDataURL:()=>''})},addEventListener(){},setTimeout(){},setInterval(){},matchMedia:()=>({matches:false}),scrollTo(){},crypto};
 const memory=new Map();browser.localStorage={getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 const create=new Function('window',...Object.keys(browser),'fetch',script.slice(0,script.indexOf('render();ws();sync();if(A&&A.tmp)'))+
   '\nconst BUILD="test";return {K,entrySheet,readPaise,clearAccount,sendOnce,mergeE,mkPdf,mkLPdf,render,api,view:()=>V,state:()=>D,install(a,d){A=a;D=d;R=2;LSY=Date.now()}};');
 let hits=0,apiData,timeout=false;const keys=[];
 const ui=create(browser,...Object.values(browser),async(url,opt)=>{
   if(url.endsWith('/entry')){hits++;keys.push(JSON.parse(opt.body).rid);if(timeout)throw Error('timeout');return Response.json({ok:1})}
   return Response.json(apiData)
 });
 apiData={links:[{id:1,ph:phoneB,rn:'B'}],entries:[{id:1,amt:100000,d:'2026-12-17',link:1,dir:'g',st:'a',mine:true}],ledger:{open:500000,rows:[{id:1,acc:0,dir:'i',amt:20000,d:'2026-12-17'},{id:2,acc:0,dir:'o',amt:30000,d:'2026-12-17',due:'2027-01-01'}],accts:[]},me:{phone:phoneA},rev:2};
 ui.install({name:'Sample',phone:phoneA,token:'fixture'},apiData);
 assert.equal(ui.readPaise('1,23,456.08'),12345608);
 for(const bad of ['1.2.3','12abc','100+50','1,50','1.005'])assert.ok(Number.isNaN(ui.readPaise(bad)));
 const viewUI=ui.view();
 for(const tab of ['k','l','a','s']){viewUI.tab=tab;ui.render();assert.ok(find('#app').innerHTML.length>30)}
 viewUI.tab='k';viewUI.pid=1;ui.render();
 ui.entrySheet('g');find('#ea').value='1000.50';find('#ed').value='2026-12-17';
 const btn={};await Promise.all([ui.K.es(btn),ui.K.es(btn)]);
 assert.equal(hits,1);
 const draft={phone:phoneB,amt:1000};timeout=true;await assert.rejects(ui.sendOnce('/entry',draft));timeout=false;
 await ui.sendOnce('/entry',draft);assert.equal(keys[1],keys[2]);
 await ui.sendOnce('/entry',draft);assert.notEqual(keys[2],keys[3]);
 const rows=ui.mergeE([{id:-1},{id:1},{id:1}],{entries:[{id:1}],gone:[]});assert.equal(rows.length,1);
 browser.jspdf={jsPDF:function(){return new Proxy({output:()=>new Blob(),getNumberOfPages:()=>1,getTextWidth:()=>2},{get:(o,k)=>o[k]||(()=>{})})}};
 viewUI.pid=0;viewUI.tab='l';viewUI.f={k:'due'};ui.render();
 assert.equal((await ui.mkLPdf()).count,1);
 viewUI.f={k:'all'};viewUI.lt='i';assert.equal((await ui.mkLPdf()).count,1);
 viewUI.tab='k';viewUI.pid=1;viewUI.pq='zzzzz';assert.equal((await ui.mkPdf(apiData.links[0])).count,0);
 ui.clearAccount();assert.equal(ui.state().entries.length,0);assert.equal(browser.localStorage.getItem('bk_d'),null);

 // Check billing three days ahead using the outstanding amount after a partial payment.
 write("INSERT INTO laccts(uid,name,kind,ob,bday,dmode,dval) VALUES(1,'Card','c',-100000,15,'days',3)");
 write("INSERT INTO lentries(uid,dir,amt,acc,d) VALUES(1,'i',20000,2,'2026-12-10')");
 await w.handler.scheduled({},env,{});await w.handler.scheduled({},env,{});
 assert.equal(get("SELECT COUNT(*) n FROM notes WHERE kind='acdue'").n,1);
 assert.equal(get("SELECT amt FROM notes WHERE kind='acdue'").amt,80000);
 assert.equal((await call('/tfa/setup')).status,503);
 assert.equal((await call('/admin',{act:'login'})).status,503);
 const oldID=write("INSERT INTO lentries(uid,dir,amt,d,cat) VALUES(1,'o',25,'2026-12-01','Transfer')").lastInsertRowid;
 assert.equal((await call('/ledger/del',{id:oldID})).status,409);
 assert.equal((await call('/ledger/edit',{id:oldID,amt:100})).status,404);
 const party=get('SELECT id FROM parties WHERE ph=? AND uid=1',phoneB);
 write('INSERT INTO cuts(uid,ph,cut) VALUES(1,?,2)',phoneB);
 assert.equal((await call('/pay/request',{id:party.id,expected:99800})).status,409);
 const phoneD='9000000004';
 assert.equal((await call('/entry',{...entry,rid:rid(),phone:phoneD})).status,200);
 const unjoined=get('SELECT id FROM parties WHERE ph=? AND uid=1',phoneD);
 db.exec("CREATE TRIGGER stop_purge BEFORE INSERT ON khbin BEGIN SELECT RAISE(ABORT,'test'); END");
 await assert.rejects(call('/party/delete',{id:unjoined.id}));
 assert.equal(get("SELECT COUNT(*) n FROM parties WHERE ph=?",phoneD).n,1);
 db.exec("DROP TRIGGER stop_purge");
 assert.equal((await call('/party/delete',{id:unjoined.id})).purged,1);
 assert.equal(get("SELECT COUNT(*) n FROM entries WHERE b=?",phoneD).n,0);
 const archive=get("select * from khbin where b=?",phoneD);
 await w.restoreArchive(q,archive);
 assert.equal(get("SELECT COUNT(*) n FROM entries WHERE b=?",phoneD).n,1);
 const before=JSON.stringify(db.prepare("SELECT * FROM entries ORDER BY id").all());
 write("UPDATE meta SET v='28' WHERE k='mig'");
 await w.ensureSchema(q);
 assert.equal(JSON.stringify(db.prepare("SELECT * FROM entries ORDER BY id").all()),before);
 assert.equal(get("SELECT v FROM meta WHERE k='mig'").v,'29');
 assert.equal(get('PRAGMA integrity_check').integrity_check,'ok');
 assert.equal((await call('/logout')).status,200);
 assert.equal((await call('/sync',{rev:-1})).status,401);
 // MORE
 await Promise.all(background);
 db.close();
 return 'All isolated checks passed';
}
console.log(await suite(source,app,DatabaseSync,assert,webcrypto));