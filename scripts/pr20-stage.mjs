// No Wrangler defaults, arbitrary target URLs, third-party packages or production datasets.
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const { STAGE_TOKEN: token, STAGE_ACCOUNT: account, PRODUCTION_ACCOUNT: production,
  RUNNER_TEMP: temp, GITHUB_REPOSITORY: repo, GITHUB_REF: ref } = process.env;
const hash = value => createHash('sha256').update(value).digest('hex');
const id = 'bk20-stage-' + randomBytes(10).toString('hex');
const scripts = new Set(), sockets = [];
let database, domain, phase = 'isolation checks';

async function cf(path, method = 'GET', body) {
  const form = body instanceof FormData;
  const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { Authorization: 'Bearer ' + token, ...(form ? {} : {'Content-Type':'application/json'}) },
    body: form ? body : JSON.stringify(body)
  });
  assert(response.ok);
  const json = await response.json();
  assert(json.success);
  return json.result;
}
async function query(sql, params = []) {
  const result = await cf('/d1/database/' + database + '/query', 'POST', {sql,params});
  assert.equal(result.length,1);
  assert(result[0].success);
  return result[0].results;
}
async function deploy(version, code) {
  const name = id + '-v' + version;
  const path = '/workers/scripts/' + name;
  const metadata = {
    main_module:'worker.js', compatibility_date:'2025-01-01',
    migrations:{new_tag:'v1',steps:[{new_sqlite_classes:['Hub']}]},
    observability:{enabled:false},
    bindings:[
      {type:'d1',name:'DB',id:database},
      {type:'durable_object_namespace',name:'HUB',class_name:'Hub'},
      {type:'plain_text',name:'GOOGLE_CLIENT_ID',text:'disabled.invalid'},
      {type:'plain_text',name:'ALLOWED_ORIGINS',text:'https://isolated.invalid'}
    ]
  };
  const form = new FormData();
  form.set('metadata',JSON.stringify(metadata));
  form.set('worker.js',new Blob([code],{type:'application/javascript+module'}),'worker.js');
  await cf(path,'PUT',form);
  scripts.add(path);
  await cf(path+'/subdomain','POST',{enabled:true,previews_enabled:false});
  const origin = 'https://' + name + '.' + domain + '.workers.dev';
  // The Worker initializes D1 before rejecting unauthenticated sync requests.
  for(let attempt=0;attempt<25;attempt++){
    const res = await fetch(origin+'/sync',{method:'POST',body:'{}',redirect:'manual',
      signal:AbortSignal.timeout(10000)}).catch(()=>null);
    if(res?.status===401){
      assert.equal((await query("SELECT v FROM meta WHERE k='mig'"))[0].v,String(version));
      return origin;
    }
    assert(!res || res.status===404 || res.status>=500);
    await delay(3000);
  }
  throw Error();
}
async function remove(path){
  assert(scripts.has(path));
  await cf(path,'DELETE');
  scripts.delete(path);
}
async function session(origin, key){
  let revision=0, lv, observed=0;
  async function post(path,data,expected=200){
    const r=await fetch(origin+'/'+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(data)});
    assert.equal(r.status,expected);
    return r.json();
  }
  async function sync(live){
    if(live){
      for(let n=0;n<150 && observed<=revision;n++)await delay(100);
      assert(observed>revision);
    }
    const state=await post('sync',{rev:revision,lv});
    assert(state.rev>revision && state.ledger && !state.entries.length);
    if(live)assert.equal(state.rev,observed);
    revision=state.rev;
    lv=state.lv;
    return state.ledger;
  }
  const {t}=await post('ws/ticket',{});
  assert(t);
  const socket=new WebSocket(origin.replace('https:','wss:')+'/ws?t='+encodeURIComponent(t));
  sockets.push(socket);
  socket.onmessage=event=>{
    try { const {r}=JSON.parse(event.data); if(Number.isInteger(r))observed=Math.max(observed,r); } catch {}
  };
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(reject,15000);
    socket.onopen=()=>{clearTimeout(timer);resolve()};
    socket.onerror=()=>{clearTimeout(timer);reject()};
  });
  return {post,sync};
}

function check(ledger, amount, classified){
  const {rows,accts,open}=ledger;
  assert.equal(rows.length,amount?2:1);
  const bal=new Map([[0,open],...accts.map(a=>[a.id,a.ob])]);
  let out=0,expenses=0;
  for(const row of rows){
    assert.equal(row.dir,'o');
    bal.set(row.acc,bal.get(row.acc)-row.amt);
    out+=row.amt;
    if(row.expense)expenses+=row.amt;
  }
  const liquid=bal.get(0)+bal.get(1);
  assert.deepEqual([bal.get(1),liquid,out,liquid+bal.get(2),expenses],
    [8988-amount,40879-amount,4343107+amount,-81651-amount,classified]);
  return rows.at(-1);
}

async function run(){
  assert(repo==='sidhxyz/bright-khata' && ref==='refs/heads/feature/personal-expenses');
  assert(token && /^[a-f0-9]{32}$/.test(account) && /^[a-f0-9]{32}$/.test(production));
  assert.notEqual(account,production);
  const old=readFileSync(temp+'/schema30.js'), current=readFileSync('worker.js');
  assert.equal(hash(old),'8364cc70caad377b310ff20aaaa5485072e4b19631967e983947d0d5b5c252bc');
  assert.equal(hash(current),'9442bb89f728bef72836ae6fae729348caa7592b47c689f68d88a155be69426c');
  domain=(await cf('/workers/subdomain')).subdomain;
  assert(/^bk20-stage-[a-z0-9]{4,24}$/.test(domain));
  assert.deepEqual(await cf('/workers/scripts'),[]);
  assert.deepEqual(await cf('/d1/database'),[]);
  console.log('Empty staging account verified. Disposable prefix: '+id);

  phase='disposable database creation';
  const created=await cf('/d1/database','POST',{name:id});
  assert(created.name===id && /^[a-f0-9-]{36}$/.test(created.uuid));
  assert.notEqual(created.uuid,'e2463ea4-baa6-4d23-9107-39ea8b729f0a');
  database=created.uuid;

  phase='schema 30 initialization and synthetic data';
  await deploy(30,old);
  await remove('/workers/scripts/'+id+'-v30');
  assert.deepEqual(await query('SELECT id FROM users LIMIT 1'),[]);
  await query("INSERT INTO users(ph,name) VALUES('0000000001','Staging')");
  await query("INSERT INTO ledgers(uid,ob) VALUES(1,4374998)");
  await query("INSERT INTO laccts(uid,name,kind,ob) VALUES(1,'Slice Saving Account','b',8988),(1,'Card','c',-122530)");
  await query("INSERT INTO lentries(uid,dir,amt,d,acc) VALUES(1,'o',4343107,'2026-01-01',0)");
  const keys=[randomBytes(36).toString('hex'),randomBytes(36).toString('hex')];
  for(const key of keys)await query('INSERT INTO sess(h,uid,at,seen) VALUES(?,1,?,?)',[hash(key),Date.now(),Date.now()]);
  const snapshot=async()=>Promise.all(['lentries','laccts','ledgers','sess','entries'].map(
    table=>query('SELECT * FROM '+table+' ORDER BY rowid')));
  const before=await snapshot();
  assert(!('expense' in before[0][0]));
  phase='schema 31 migration and preservation';
  const origin=await deploy(31,current);
  before[0][0].expense=null;
  assert.deepEqual(await snapshot(),before);
  assert.equal((await query("SELECT name FROM sqlite_master WHERE type='trigger' AND name='lv_expense'")).length,1);
  console.log('D1 migration 30 to 31 preserved the synthetic records.');

  phase='WebSocket authentication';
  const [a,b]=await Promise.all(keys.map(k=>session(origin,k)));
  async function verify(amount,classified,live=true){
    const [one,two]=await Promise.all([a.sync(live),b.sync(live)]);
    assert.deepEqual(one,two);
    return check(one,amount,classified);
  }
  await verify(0,0,false);
  phase='concurrent creation and replay';
  const chai={dir:'o',amt:500,acc:1,note:'Chai',date:'2026-12-27',expense:'Food'};
  const request={...chai,operationId:randomBytes(16).toString('hex')};
  await Promise.all([a.post('ledger/add',request),b.post('ledger/add',request)]);
  assert((await a.post('ledger/add',request)).replayed);
  const original=await verify(500,500);
  const row={id:original.id};
  phase='expense edit';
  await b.post('ledger/edit',{...chai,...row,amt:750,original});
  await verify(750,750);
  phase='classification removal';
  await a.post('ledger/expense',{...row,previous:'Food',expense:null});
  await verify(750,0);
  phase='copy and duplicate rejection';
  const copy={...row,expense:'Food'};
  await b.post('ledger/expense',copy);
  await a.post('ledger/expense',copy,409);
  await verify(750,750);
  phase='delete and retry';
  await a.post('ledger/del',row);
  assert((await b.post('ledger/add',request)).replayed);
  await verify(0,0);
  assert.deepEqual(await query('SELECT * FROM lentries ORDER BY rowid'),before[0]);
  console.log('Five live updates reached both sessions. Account, ledger, outflow, net worth, expense and retry checks passed.');
}

// Never print API bodies, URLs, request headers, SQL parameters or exception objects.
try { await run() }
catch { console.error('Failed during '+phase+'.'); process.exitCode=1 }
finally {
  for(const socket of sockets)socket.close();
  for(const path of scripts){
    try { await remove(path) } catch { process.exitCode=1 }
  }
  if(database && scripts.size===0){
    try { await cf('/d1/database/'+database,'DELETE');database=null } catch { process.exitCode=1 }
  }
  if(database || scripts.size)console.error('Cleanup incomplete. Inspect the disposable prefix in the staging account.');
}
