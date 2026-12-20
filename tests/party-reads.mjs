// Run in isolation. All HTTP traffic is either blocked or handled by a local Worker fixture.
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {db,env,worker,post,read} from './sqlite-fixture.mjs';
const account={phone:'9000000000',name:'Fixture',token:'fixture'};
const login=token=>db.prepare('INSERT OR REPLACE INTO sess(h,uid,at,seen) VALUES(?,1,?,?)')
 .run(createHash('sha256').update(token).digest('hex'),Date.now(),Date.now());
await worker.scheduled({},env,{});
db.exec(`INSERT INTO users(ph,name) VALUES('9000000000','A'),('9000000001','B'),('9000000002','C');
 INSERT INTO parties(uid,ph,n) VALUES(1,'9000000001','B'),(1,'9000000002','C');
 INSERT INTO entries(a,b,dir,amt,d,st) VALUES
 ('9000000001','9000000000','g',501,'2025-02-03','a'),
 ('9000000000','9000000001','r',625,'2025-02-03','a'),
 ('9000000002','9000000001','g',700,'2025-02-03','a'),
 ('9000000002','9000000000','g',800,'2025-02-03','a')`);
login('fixture');
const snapshot=()=>['entries','lentries','ledgers','laccts','parties'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all());
const before=snapshot();
// Keep the same Worker alive across the migration, including an unchanged user revision.
const pre=await post('sync',{trackReads:true});
assert.equal(pre.owner,undefined);
const src=read('worker.js').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};');
const instance=async tag=>(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64')+'#'+tag)).default;
const writer=await instance('writer');
const acknowledge=owner=>writer.fetch(new Request('https://fixture.invalid/party/read',{
 method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify({owner,ids:[1]})
}),env,{});
assert.equal((await acknowledge('missing')).status,503);
db.exec(read('migrations/party-reads.sql'));
db.exec(read('migrations/party-reads.sql'));
const upgraded=await post('sync',{trackReads:true,rev:pre.rev});
assert.ok(upgraded.owner,'warm Worker must detect party_reads without restarting');
assert.equal(upgraded.rev,pre.rev);
assert.deepEqual(upgraded.readIds,[]);
const app=worker;
const request=(path,body,token='fixture')=>app.fetch(new Request('https://fixture.invalid'+path,{
 method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(body)
}),env,{});
const receipts=()=>db.prepare('SELECT eid FROM party_reads WHERE uid=1 ORDER BY eid').all().map(r=>r.eid);
const initial=await (await request('/sync',{trackReads:true})).json();
const {owner}=initial;
assert.ok(owner);
assert.equal((await request('/party/read',{ids:[1],owner:'wrong'})).status,409);
assert.equal((await request('/party/read',{ids:[1],owner},'no-session')).status,401);
await request('/party/read',{ids:[2,3,999],owner});
assert.deepEqual(receipts(),[]);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
const errors=[];
let offline=false;
async function device(token){
 const page=await browser.newPage({serviceWorkers:'block'});
 page.setDefaultTimeout(6000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async r=>{
  const req=r.request(),url=new URL(req.url());
  if(req.url()==='http://localhost/index.html')return r.fulfill({path:'index.html'});
  if(req.method()!=='POST'||!['/sync','/party/read','/logout'].includes(url.pathname))return r.abort();
  if(offline&&url.pathname==='/party/read')return r.abort();
  const res=await request(url.pathname,req.postDataJSON(),req.headers().authorization.slice(7));
  await r.fulfill({status:res.status,json:await res.json(),headers:{'access-control-allow-origin':'*'}});
 });
 await page.goto('http://localhost/index.html');
 if(await page.isVisible('#in'))await page.click('#in');
 await signIn(page,token);
 return page;
}
async function signIn(p,token){
 login(token);
 await p.evaluate(data=>gOk(data),{...account,token});
 await p.waitForFunction(()=>D.owner&&!SB);
}
const badges=p=>p.locator('[data-k=open].pend').evaluateAll(nodes=>nodes.map(x=>+x.dataset.id).sort());
const back=p=>p.evaluate(()=>{V.pid=0;render()});
const openParty=async(p,id=1)=>{
 if(await p.isVisible("#in"))await p.click("#in");
 await p.click('[data-k=open][data-id="'+id+'"]');
 await p.waitForFunction(()=>!readFlight&&!SB);
};
try{
 const a=await device('fixture'),b=await device('second');
 assert.deepEqual(await badges(a),[1,2]);
 await openParty(a);
 assert.deepEqual(receipts(),[1]);
 // A second warm Worker can receive a retry before its next sync.
 assert.equal((await acknowledge(owner)).status,200);
 assert.deepEqual(receipts(),[1]);
 const cold=await instance('cold');
 const fresh=await cold.fetch(new Request('https://fixture.invalid/sync',{
  method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify({trackReads:true})
 }),env,{});
 assert.deepEqual((await fresh.json()).readIds,[1]);
 await back(a);
 assert.deepEqual(await badges(a),[2]);
 await b.evaluate(()=>sync());
 assert.deepEqual(await badges(b),[2]);
 await a.evaluate(()=>K.out());
 await signIn(a,'fresh');
 assert.deepEqual(await badges(a),[2]);
 await a.reload();await a.waitForFunction(()=>D.owner&&!SB);
 assert.deepEqual(await badges(a),[2]);
 assert.deepEqual(snapshot(),before);
 const add=()=>db.exec("INSERT INTO entries(a,b,dir,amt,d,st) VALUES('9000000001','9000000000','g',1,'2020-01-01','a'); UPDATE users SET rev=rev+1 WHERE id=1");
 add();add();
 await a.evaluate(()=>sync());
 assert.equal(await a.evaluate(()=>partySummaries().get(1).pending),2);
 offline=true;await openParty(a);await back(a);
 assert.deepEqual(await badges(a),[2]);
 assert.deepEqual(receipts(),[1]);
 await a.reload();await a.waitForFunction(()=>D.owner&&!SB&&!readFlight);
 assert.deepEqual(await badges(a),[2]);
 offline=false;
 await a.evaluate(()=>flushReads());
 assert.deepEqual(receipts(),[1,5,6]);
 await openParty(a);
 add();await a.evaluate(()=>sync());
 await a.waitForFunction(()=>!readFlight);
 assert.deepEqual(receipts(),[1,5,6,7]);
 await request('/party/read',{ids:[1,5,5],owner});
 assert.deepEqual(receipts(),[1,5,6,7]);
 await b.evaluate(()=>sync());
 assert.deepEqual(await badges(b),[2]);
 // A filtered view should acknowledge a higher ID without swallowing an earlier hidden one.
 await back(a);
 add();add();
 db.exec("UPDATE entries SET kh='Work' WHERE id=9");
 await a.evaluate(()=>sync(1));
 await a.evaluate(()=>{V.pid=1;V.khp=1;V.kh='Work';render()});
 await a.waitForFunction(()=>!readFlight&&!SB);
 assert.deepEqual(receipts(),[1,5,6,7,9]);
 await back(a);
 assert.deepEqual(await badges(a),[1,2]);
 await openParty(a);
 assert.deepEqual(receipts(),[1,5,6,7,9]);
 await a.evaluate(()=>{V.kh="";render()});
 await a.waitForFunction(()=>!readFlight&&!SB);
 assert.deepEqual(receipts(),[1,5,6,7,8,9]);
 // Simulate a pending offline view followed by immediate logout, then sign back in.
 await back(a);offline=true;await openParty(a,2);
 await a.evaluate(()=>K.out());
 offline=false;
 await signIn(a,'again');
 await a.waitForFunction(()=>!readFlight&&!SB);
 assert.deepEqual(await badges(a),[]);
 assert.deepEqual(receipts(),[1,4,5,6,7,8,9]);
 assert.equal(await a.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('bk_pending_read:')).length),0);
 // Emulate an upgrade from an account-matched offline cache. Do not import newer arrivals.
 add();add();
 const legacy=await (await request('/sync',{},'again')).json();
 await a.evaluate(data=>{
  localStorage.setItem('bk_d',JSON.stringify({u:A.phone,d:data,r:data.rev}));
  localStorage.setItem('bk_seen',JSON.stringify({'9000000001':10}));
 },legacy);
 await a.reload();
 await a.waitForFunction(()=>D.owner&&!SB&&!readFlight);
 assert.deepEqual(receipts(),[1,4,5,6,7,8,9,10]);
 assert.equal(await a.evaluate(()=>partySummaries().get(1).pending),1);
 // A second account sharing an entry cannot read the first account's receipts.
 db.prepare('INSERT INTO sess(h,uid,at,seen) VALUES(?,2,?,?)')
  .run(createHash('sha256').update('other').digest('hex'),Date.now(),Date.now());
 const other=await (await request('/sync',{trackReads:true},'other')).json();
 assert.notEqual(other.owner,owner);
 assert.deepEqual(other.readIds,[]);
 assert.equal((await request('/party/read',{ids:[2],owner},'other')).status,409);
 await request('/party/read',{ids:[2],owner:other.owner},'other');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM party_reads WHERE uid=2').get().n,1);
 db.exec('DELETE FROM users WHERE id=2');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM party_reads WHERE uid=2').get().n,0);
 assert.deepEqual(receipts(),[1,4,5,6,7,8,9,10]);
 assert.deepEqual(errors,[]);
 console.log('Read status passed: scoped receipts, logout/login, refresh, two devices, offline retry, new and duplicate IDs, unchanged finances');
}finally{await browser.close();db.close()}
