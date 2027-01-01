import {waitUntil} from 'cloudflare:workers';
const WCTX={waitUntil:p=>waitUntil(p)};   // always bound to the current request (a shared ctx could drop pushes)
// Bright Khata API: Cloudflare Worker + D1 (data) + Durable Object "Hub" (realtime pings)
const H={'content-type':'application/json','access-control-allow-origin':'*','x-content-type-options':'nosniff','cache-control':'no-store','referrer-policy':'no-referrer','x-frame-options':'DENY','content-security-policy':"default-src 'none'; frame-ancestors 'none'",'permissions-policy':'camera=(), microphone=(), geolocation=()','strict-transport-security':'max-age=31536000; includeSubDomains','access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'GET,POST,OPTIONS','access-control-max-age':'86400','access-control-expose-headers':'server-timing'};
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:H}),er=(m,s=400)=>J({error:m},s);
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
// session tokens are stored only as SHA-256 hashes, so a database leak cannot be used to sign in
const th=async t=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(t))));
const newTok=()=>crypto.randomUUID()+crypto.randomUUID();
// sessions: one row per signed-in device (only the SHA-256 of the token is stored). 30 days idle or 180 days total, then it must sign in again.
const PUSH_WINDOW=60*864e5; // Older clients only requested a 60-day lease.
const PUSH_TTL=864e5; // Lifetime of one message, independent of registration age.
const SIDLE=30*864e5,SMAX=180*864e5;
const newSess=async(q,uid,req,sub,tfon=0,tfs=null)=>{const t=newTok(),h=await th(t),now=Date.now(),dev=String((req&&req.headers.get('user-agent'))||'').slice(0,80);
 const [r]=await q.batch([q.prepare('INSERT INTO sess(h,uid,at,seen,dev) SELECT ?,id,?,?,? FROM users WHERE id=? AND dis=0 AND gsub=? AND tfon=? AND tfs IS ?').bind(h,now,now,dev,uid,sub,tfon,tfs),q.prepare('DELETE FROM sess WHERE uid=?1 AND h NOT IN (SELECT h FROM sess WHERE uid=?1 ORDER BY seen DESC LIMIT 10)').bind(uid)]);return r.meta.changes?t:null};
// Read the current session on every authenticated request, including writes.
const authTok=async(q,t)=>{if(!t)return null;const h=await th(t),now=Date.now();
 const u=await q.prepare('SELECT u.*,s.at _sat,s.seen _sseen FROM sess s JOIN users u ON u.id=s.uid WHERE s.h=?').bind(h).first();   // session + user in ONE database trip
 if(!u)return null;
 if(u._sseen<now-SIDLE||u._sat<now-SMAX){await q.prepare('DELETE FROM sess WHERE h=?').bind(h).run();return null}
 if(u._sseen<now-36e5)await bg((async()=>{await q.prepare('UPDATE sess SET seen=? WHERE h=?').bind(now,h).run();if(Math.random()<.02)await q.prepare(`DELETE FROM sess WHERE seen<?1 AND h NOT IN
 (SELECT b.v FROM meta b JOIN meta x ON x.k='px:'||substr(b.k,4)
 WHERE b.k GLOB 'ps:*' AND b.v IS NOT NULL AND CAST(x.v AS INTEGER)>?2)`).bind(now-SIDLE,now).run();if(Math.random()<.2)await q.prepare('DELETE FROM rl WHERE t<?').bind(now-2*864e5).run()})());   // after the reply, not before it
 delete u._sat;delete u._sseen;u._h=h;return u};
const killSess=async(q,uid)=>{await q.batch([q.prepare('DELETE FROM sess WHERE uid=?').bind(uid),q.prepare('DELETE FROM push_subs WHERE uid=?').bind(uid),q.prepare('UPDATE users SET tok=? WHERE id=?').bind(await th(crypto.randomUUID()+crypto.randomUUID()),uid)])};   // sign out of EVERY device
// The rotated legacy token marks the exact account updated by this batch.
// A failed compare-and-set cannot revoke sessions for a different identity.
async function recoveryChange(q,x,update,finish=false){
 const marker=await th(crypto.randomUUID()+crypto.randomUUID());
 const guard='EXISTS(SELECT 1 FROM users WHERE id=? AND tok=?)';
 const batch=[await update(marker),
  q.prepare('DELETE FROM sess WHERE uid=? AND '+guard).bind(x.id,x.id,marker),
  q.prepare('DELETE FROM push_subs WHERE uid=? AND '+guard).bind(x.id,x.id,marker)];
 if(finish)batch.push(q.prepare('UPDATE tfreq SET done=1 WHERE ph=? AND '+guard).bind(x.ph,x.id,marker));
 return (await q.batch(batch))[0];
}
const killOthers=(q,uid,h)=>q.batch([q.prepare('DELETE FROM sess WHERE uid=? AND h<>?').bind(uid,h),
 q.prepare("DELETE FROM push_subs WHERE uid=? AND NOT EXISTS (SELECT 1 FROM meta WHERE k='ps:'||push_subs.id AND v=?)").bind(uid,h)]);   // sign out every device except this one
// brute-force guard: counts only FAILED attempts per key (phone or IP) in a rolling window
const WIN15=9e5;
const rlOk=async(q,k,max,win)=>{const r=await q.prepare('SELECT n,t FROM rl WHERE k=?').bind(k).first();return !r||r.t<Date.now()-win||r.n<max};
const rlFail=async(q,k,win)=>{const now=Date.now();await q.prepare("INSERT INTO rl(k,n,t) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN t<? THEN 1 ELSE n+1 END, t=CASE WHEN t<? THEN ? ELSE t END").bind(k,now,now-win,now-win,now).run()};
const thrStmt=(q,k,max,win)=>{const now=Date.now();return q.prepare('INSERT INTO rl(k,n,t) VALUES(?1,1,?2) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN t<?3 THEN 1 WHEN n<=?4 THEN n+1 ELSE n END, t=CASE WHEN t<?3 THEN ?2 ELSE t END RETURNING n').bind(k,now,now-win,max)};
const thrOk=(res,max)=>{const r=res&&res.results&&res.results[0];return !!r&&r.n<=max};
const throttle=async(q,k,max,win)=>thrOk(await thrStmt(q,k,max,win).all(),max);   // check + count in ONE database trip
const hash=async(p,s)=>{const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(p),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new TextEncoder().encode(s),iterations:100000},k,256))};
const ph10=v=>String(v||'').replace(/\D/g,'').slice(-10);
const hub=(env,id)=>env.HUB.get(env.HUB.idFromName(String(id)));
// bump revision of the users matching `where`, then ping each of their open devices
const pingRows=async(env,rows,ex)=>{if(rows.length)wakeBell(env);const p=Promise.all(rows.map(x=>hub(env,x.id).fetch('https://hub/ping?r='+x.rev+(ex&&ex.id===x.id?'&e='+encodeURIComponent(JSON.stringify(ex.e)):'')).catch(()=>0)));if(WCTX)WCTX.waitUntil(p);else await p};   // tell the open apps to refresh (never blocks the reply)
async function bump(env,where,...a){const r=await env.DB.prepare(`UPDATE users SET rev=rev+1 WHERE ${where} RETURNING id,rev`).bind(...a).all();await pingRows(env,r.results)}

// Use the same accepted entries and per-user visibility as /sync. Empty scope means all khatas.
const BALQ=`SELECT COALESCE(SUM(CASE WHEN (a=?1)=(dir='g') THEN amt ELSE -amt END),0) balance
 FROM entries e WHERE st='a' AND ((a=?1 AND b=?2) OR (a=?2 AND b=?1))
 AND (e.id>COALESCE((SELECT cut FROM cuts WHERE uid=?3 AND ph=?2),0)
      OR e.id IN (SELECT eid FROM cutx WHERE uid=?3))
 AND (?4='' OR COALESCE(NULLIF(kh,''),'Personal')=?4)`;
async function requestPayment(env,u,b){
 const q=env.DB;
 const party=await q.prepare('SELECT p.ph,y.id FROM parties p LEFT JOIN users y ON y.ph=p.ph WHERE p.id=? AND p.uid=?').bind(+b.id,u.id).first();
 if(!party)return er('Party not found.',404);
 if(!party.id)return er('This party is not on Bright Khata yet, so they cannot get a notification.');
 const {ph,id}=party,kh=b.kh??'',expected=b.amount??null;
 if(typeof kh!=='string'||kh.length>30||kh!==kh.trim()||
    (expected!==null&&(!Number.isSafeInteger(expected)||expected<=0)))return er('Check the amount and khata.');
 const now=Date.now(),key='pay:'+u.id+':'+id,info=JSON.stringify({kh,request:crypto.randomUUID()});
 // One D1 transaction. The unique marker ties the rate limit and revision to this insert.
 // Existing clients omit amount and receive the current visible all-khata balance.
 const made="EXISTS(SELECT 1 FROM notes WHERE uid=?1 AND kind='pay' AND info=?2)";
 const result=await q.batch([
  q.prepare(`INSERT INTO notes(uid,kind,ph,name,amt,at,info)
   SELECT ?5,'pay',?1,?6,balance,?7,?8 FROM (${BALQ}) WHERE balance>0
   AND (?9 IS NULL OR balance=?9)
   AND EXISTS(SELECT 1 FROM parties p JOIN users y ON y.ph=p.ph WHERE p.uid=?3 AND p.ph=?2 AND p.id=?10 AND y.id=?5)
   AND NOT EXISTS(SELECT 1 FROM blocks WHERE (uid=?3 AND ph=?2) OR (uid=?5 AND ph=?1))
   AND NOT EXISTS(SELECT 1 FROM rl WHERE k=?11 AND t>?7-3600000)
   AND NOT EXISTS(SELECT 1 FROM notes WHERE uid=?5 AND kind='pay' AND ph=?1 AND at>?7-3600000)
   RETURNING amt`).bind(u.ph,ph,u.id,kh,id,u.name,now,info,expected,+b.id,key),
  q.prepare(`INSERT INTO rl(k,n,t) SELECT ?3,1,?4 WHERE ${made}
    ON CONFLICT(k) DO UPDATE SET t=excluded.t,n=1`).bind(id,info,key,now),
  q.prepare(`UPDATE users SET rev=rev+1 WHERE id=?1 AND ${made} RETURNING id,rev`).bind(id,info),

 ]);
 const saved=result[0].results[0];
 if(!saved){
  if(await q.prepare('SELECT 1 FROM blocks WHERE (uid=? AND ph=?) OR (uid=? AND ph=?)').bind(u.id,ph,id,u.ph).first())return er('You cannot send a request to this party.');
  if(await q.prepare("SELECT 1 FROM rl WHERE k=?1 AND t>?2 UNION ALL SELECT 1 FROM notes WHERE uid=?3 AND kind='pay' AND ph=?4 AND at>?2").bind(key,now-36e5,id,u.ph).first())
   return er('Request already sent. You can send it again after 1 hour.',429);
  const balance=(await q.prepare(BALQ).bind(u.ph,ph,u.id,kh).first()).balance;
  return balance<=0?er('Nothing to collect. This party does not owe you.'):er('Your balance changed. Refresh and check it before requesting payment.',409);
 }
 await pingRows(env,result[2].results);

 await bg(lg(q,'user','pay_request',u.ph,ph));
 return J({ok:1,amount:saved.amt,kh});
}
// in-app notification for a user (shows in the bell), then ping their devices
const note=async(env,uid,kind,ph,name,amt,info)=>{const q=env.DB,r=await q.batch([q.prepare('INSERT INTO notes(uid,kind,ph,name,amt,at,info) VALUES(?,?,?,?,?,?,?)').bind(uid,kind,ph,name,amt||0,Date.now(),info||null),
 q.prepare('UPDATE users SET rev=rev+1 WHERE id=? RETURNING id,rev').bind(uid),
]);   // Keep historical notifications. The 100-row limit is for Bell reads only.
 await pingRows(env,r[1].results)};

const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const amountFormat=new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const dateFormat=new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',year:'numeric'});
const fmt=p=>'₹'+amountFormat.format(Math.abs(p)/100);
function dt(s){const d=new Date(s+'T00:00:00');return Number.isNaN(d.getTime())?'Invalid Date':dateFormat.format(d)}
// BEGIN shared bell renderer
function bellContent(type,n,w){
 const r=n,e=n,d=e.st==='a';
function paymentNote(n,w){
 let k='';try{k=JSON.parse(n.info||'{}').kh||''}catch{}
 return w+' requests payment of <b class="bad">'+fmt(n.amt)+'</b>'+(k?' for '+esc(k):'')+'. Please clear it.'
}
function dueNote(n,w){let c={};try{c=JSON.parse(n.info||'{}')}catch(e){}const g=n.name==='get',s0=c.s||'d0',k=+c.n||0,lead=s0==='od'?'Overdue'+(k>0?' by '+k+(k===1?' day':' days'):''):s0==='d1'?'Due tomorrow':s0==='d7'?'Due in '+k+' days':'Due today';return lead+': '+(g?'collect <b class="ok">'+fmt(n.amt)+'</b> from '+w:'pay <b class="bad">'+fmt(n.amt)+'</b> to '+w)+(c.k&&c.k!=='Personal'?' ('+esc(c.k)+')':'')+'.'}
function kmNote(n,w){let c={};try{c=JSON.parse(n.info||'{}')}catch(e){}return w+' moved an entry of <b>'+fmt(n.amt)+'</b> from khata “'+esc(c.f||'')+'” to “'+esc(c.t||'')+'”.'}
/* Bell text for an edited entry */
function editNote(n,w){let c=[];try{c=JSON.parse(n.info||'[]')}catch(e){}const L={amt:'Amount',note:'Note',d:'Date',due:'Due date'},val=(k,v)=>k==='amt'?fmt(+v):(k==='d'||k==='due')?(v?dt(v):'None'):(v?esc(v):'None');
 return w+' edited an entry of <b>'+fmt(n.amt)+'</b>.'+c.map(x=>L[x[0]]?'<br><small>'+L[x[0]]+': '+val(x[0],x[1])+' → <b>'+val(x[0],x[2])+'</b></small>':'').join('')}
function krNote(n,w){let c={};try{c=JSON.parse(n.info||'{}')}catch(e){}const f=esc(c.f||''),t=esc(c.t||'');return n.kind==='krok'?w+' agreed. Khata “'+f+'” is now “'+t+'”.':w+' kept the name of khata “'+f+'”. The rename was not approved.'}
function kdNote(n,w){let c={};try{c=JSON.parse(n.info||'{}')}catch(e){}const k=esc(c.k||'');return n.kind==='kdok'?w+' agreed. Khata “'+k+'” and its entries were deleted.':w+' kept khata “'+k+'”. The delete was not approved.'}
 if(type==='e'&&d&&e.er)return w+' wants to change an entry: <span class="'+(e.dir==='g'?'bad':'ok')+'">'+(e.dir==='g'?'you gave ':'you got ')+fmt(e.amt)+'</span> → <b>'+fmt(e.er.amt)+'</b> · '+dt(e.er.d)+(e.er.note?' · '+esc(e.er.note):'');
 if(type==='e')return w+(d?' wants to delete ':' says ')+'<span class="'+(e.dir==='g'?'bad':'ok')+'">'+(e.dir==='g'?'you gave ':'you got ')+fmt(e.amt)+'</span>'+(e.note?' · '+esc(e.note):'')+' · '+dt(e.d);
 if(type==='r')return w+' wants to rename khata “'+esc(r.f)+'” to “'+esc(r.t)+'”.';
 if(type==='k')return w+' wants to delete khata “'+esc(r.k)+'” and all its entries.';
 if(type==='o')return w+' wants to share a khata with you. You get only the entries you do not have. They are added to your khata, you can edit them, and they count in your balance.';
 return n.kind==='msg'?'<b>Bright Khata</b><br>'+esc(n.name):n.kind==='due'?dueNote(n,w):n.kind==='ldue'?(n.name==='i'?'Ledger due: <b class="ok">'+fmt(n.amt)+'</b> money in.':'Ledger due: <b class="bad">'+fmt(n.amt)+'</b> money out.'):n.kind==='acdue'?'Outstanding balance for <b>'+w+'</b>: <b class="bad">'+fmt(n.amt)+'</b>.':n.kind==='orok'?w+' accepted the khata you shared. It is now in their khata.':n.kind==='orno'?w+' did not accept the khata you shared. Nothing changed.':n.kind==='kmove'?kmNote(n,w):n.kind==='krok'||n.kind==='krno'?krNote(n,w):n.kind==='kdok'||n.kind==='kdno'?kdNote(n,w):n.kind==='edit'?editNote(n,w):n.kind==='pay'?paymentNote(n,w):n.kind==='del'?w+' deleted you from their khata.':esc(n.name||'You have a new notification.');
}
// END shared bell renderer

// ---- Web Push (VAPID + RFC 8291 aes128gcm). Secrets: VAPID_PUBLIC, VAPID_PRIVATE, optional VAPID_SUBJECT ----
const b64u=b=>{let s='';new Uint8Array(b).forEach(c=>s+=String.fromCharCode(c));return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const unb64u=s=>{s=String(s).replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';return Uint8Array.from(atob(s),c=>c.charCodeAt(0))};
const bcat=(...a)=>{const o=new Uint8Array(a.reduce((n,x)=>n+x.length,0));let i=0;a.forEach(x=>{o.set(x,i);i+=x.length});return o};
const PUSHOK=/^https:\/\/([\w-]+\.)*(googleapis\.com|mozilla\.com|mozaws\.net|push\.apple\.com|notify\.windows\.com)\//;   // only real push services, never an arbitrary URL
async function validSubscription(ep,k){
 if(!PUSHOK.test(ep)||ep.length>1000||!/^[-_a-zA-Z0-9]{87}=?$/.test(k.p256dh)||!/^[-_a-zA-Z0-9]{22}={0,2}$/.test(k.auth))return false;
 try{
  await crypto.subtle.importKey('raw',unb64u(k.p256dh),{name:'ECDH',namedCurve:'P-256'},false,[]);
  return unb64u(k.auth).length===16;
 }catch{return false}
}
let VKEY=null;
async function vapidJwt(env,aud){if(!VKEY){const pub=unb64u(env.VAPID_PUBLIC);VKEY=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:b64u(pub.slice(1,33)),y:b64u(pub.slice(33,65)),d:env.VAPID_PRIVATE,ext:true},{name:'ECDSA',namedCurve:'P-256'},false,['sign'])}
 const te=new TextEncoder(),h=b64u(te.encode(JSON.stringify({typ:'JWT',alg:'ES256'}))),c=b64u(te.encode(JSON.stringify({aud,exp:Math.floor(Date.now()/1e3)+43200,sub:env.VAPID_SUBJECT||'mailto:admin@example.com'})));
 const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},VKEY,te.encode(h+'.'+c));return h+'.'+c+'.'+b64u(sig)}
async function pushEncrypt(sub,text){const te=new TextEncoder(),ua=unb64u(sub.p),auth=unb64u(sub.a),salt=crypto.getRandomValues(new Uint8Array(16));
 const kp=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),asPub=new Uint8Array(await crypto.subtle.exportKey('raw',kp.publicKey));
 const uaKey=await crypto.subtle.importKey('raw',ua,{name:'ECDH',namedCurve:'P-256'},false,[]),ecdh=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:uaKey},kp.privateKey,256));
 const hk=async(ikm,s,info,n)=>new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt:s,info},await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']),n*8));
 const prk=await hk(ecdh,auth,bcat(te.encode('WebPush: info\0'),ua,asPub),32),cek=await hk(prk,salt,te.encode('Content-Encoding: aes128gcm\0'),16),nonce=await hk(prk,salt,te.encode('Content-Encoding: nonce\0'),12);
 const ct=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']),bcat(te.encode(text),new Uint8Array([2]))));
 return bcat(salt,new Uint8Array([0,0,16,0,65]),asPub,ct)}
// Re-check ownership, device consent and TTL on every delivery attempt.
async function pushOne(env,s,msg){if(!await validSubscription(s.ep,{p256dh:s.p,auth:s.a}))return 'drop';
 try{
  const payload=await pushPayload(env.DB,s,msg);
  if(!payload)return 'drop';
  const ttl=Math.ceil(((msg.at||payload.at)+PUSH_TTL-Date.now())/1000);
  if(ttl<=0)return 'drop';
  const body=await pushEncrypt(s,JSON.stringify(payload)),res=await fetch(s.ep,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:String(Math.min(ttl,86400)),Urgency:'high',Authorization:'vapid t='+await vapidJwt(env,new URL(s.ep).origin)+', k='+env.VAPID_PUBLIC},body});
  if(res.ok)return 'ok';
  if(res.status===404||res.status===410){
   // A rotation may have completed while the old endpoint was in flight.
   const removed=await env.DB.prepare('DELETE FROM push_subs WHERE id=? AND uid=? AND at=? AND ep=? AND p=? AND a=?').bind(s.id,s.uid,s.at,s.ep,s.p,s.a).run();
   return removed.meta.changes?'drop':'retry'}
  return res.status===408||res.status===429||res.status>=500?'retry':'drop'}catch(e){return 'retry'}}
// ps binds the device without granting API access. New grants outlive login.
// Legacy numeric leases still require the original row: it could have been
// revoked before this Worker began removing subscriptions on password reset.
async function devices(q,where,binds,limit){
 const now=Date.now();
 return (await q.prepare(`SELECT s.id,s.uid,s.ep,s.p,s.a,s.at,b.v session,
  (SELECT v FROM meta WHERE k='pd:'||s.id) details,x.v grantType,t.seen lastSeen
  FROM (SELECT * FROM push_subs WHERE ${where}) s JOIN meta b ON b.k='ps:'||s.id AND b.v<>''
  LEFT JOIN meta x ON x.k='px:'||s.id
  LEFT JOIN sess t ON t.uid=s.uid AND t.h=b.v AND t.at>=?
  WHERE EXISTS (SELECT 1 FROM users WHERE id=s.uid AND dis=0)
  AND (x.v='ongoing' OR (x.v GLOB 'until:*' AND CAST(substr(x.v,7) AS INTEGER)>?)
   OR t.seen>=? OR (t.h IS NOT NULL AND CAST(x.v AS INTEGER)>?))
  ORDER BY s.id LIMIT ?`).bind(...binds,now-SMAX,now,now-SIDLE,now,limit).all()).results;
}
// The existing Bell rows are authoritative. Triggers store only transient
// device work, never a second copy of the message. No backfill on upgrade.
const bellSources=[
 ['notes','n','NEW.uid','NEW.at'],
 ['khren','r','(SELECT id FROM users WHERE ph=NEW.b)','NEW.at'],
 ['khdel','k','(SELECT id FROM users WHERE ph=NEW.b)','NEW.at'],
 ['oldreq','o','(SELECT id FROM users WHERE ph=NEW.a)','NEW.at']
];
const bellTriggers=bellSources.map(([table,type,uid,at])=>
 `CREATE TRIGGER IF NOT EXISTS bk_push_${table} AFTER INSERT ON ${table} BEGIN
  ${queueSQL(type,uid,at)}
 END`);
function queueSQL(type,uid,at){
 return `INSERT OR IGNORE INTO meta(k,v)
 SELECT 'pq:${type}:'||NEW.id||':'||${at}||':'||s.id,
 json_object('sid',s.id,'uid',s.uid,'registered',s.at,'created',${at},'next',0,'ref','${type}:'||NEW.id)
 FROM push_subs s WHERE s.uid=${uid};`;
}
// Pending entry actions are computed by the Bell rather than stored in notes.
// Keep only the current request's timestamp, removing it on resolution.
const requested=`CASE WHEN NEW.st='p' THEN NEW.a WHEN NEW.st='a' THEN
 CASE WHEN json_valid(NEW.ereq) THEN json_extract(NEW.ereq,'$.by') ELSE NEW.del END END`;
for(const [op,condition] of [['INSERT',"WHEN (NEW.st='p' OR NEW.del IS NOT NULL OR NEW.ereq IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM meta WHERE k='restore:silent')"],['UPDATE OF st,del,ereq','WHEN OLD.st IS NOT NEW.st OR OLD.del IS NOT NEW.del OR OLD.ereq IS NOT NEW.ereq']]){
 bellTriggers.push(`CREATE TRIGGER IF NOT EXISTS bk_push_entry_${op[0]} AFTER ${op} ON entries ${condition} BEGIN
 DELETE FROM meta WHERE k='pe:'||NEW.id;
 INSERT OR IGNORE INTO meta(k,v) SELECT 'pe:'||NEW.id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)
 WHERE (${requested}) IN (NEW.a,NEW.b);
 ${queueSQL('e',`(SELECT id FROM users WHERE ph=CASE (${requested}) WHEN NEW.a THEN NEW.b WHEN NEW.b THEN NEW.a END)`, "CAST((SELECT v FROM meta WHERE k='pe:'||NEW.id) AS INTEGER)")}
 END`);
}
bellTriggers.push("CREATE TRIGGER IF NOT EXISTS bk_push_entry_D AFTER DELETE ON entries BEGIN DELETE FROM meta WHERE k='pe:'||OLD.id; END");
function wakeBell(env){
 if(!env.VAPID_PUBLIC||!env.VAPID_PRIVATE)return;
 bg((async()=>{if(await drainPush(env))await queueFanout(env,{prefix:'pq:'})})().catch(()=>console.error('Bell dispatch deferred')));
}
const pushBinding=h=>th('bk-push-device-v1:'+h);
const plainBell=html=>html.replace(/<br>/g,'\n').replace(/<[^>]*>/g,'')
 .replace(/&(lt|gt|amp|quot|#39);/g,(_,k)=>({lt:'<',gt:'>',amp:'&',quot:'"', '#39':"'"}[k]));
// Always resolve ownership from current database rows, both at send and on tap.
async function bellTarget(q,uid,ref){
 const match=/^([nrkoet]):([1-9]\d{0,15})$/.exec(ref);
 if(!match||!Number.isSafeInteger(+match[2]))return null;
 const [,type,num]=match,id=+num;
 let row;
 if(type==='n'){
  row=await q.prepare('SELECT id,kind,ph,name,amt,at,seen,info FROM notes WHERE uid=? AND id=?').bind(uid,id).first();
 }else if(type==='e'||type==='t'){
  row=await q.prepare(`SELECT e.*,u.ph owner,CASE WHEN e.a=u.ph THEN e.b ELSE e.a END ph,
   CAST((SELECT v FROM meta WHERE k='pe:'||e.id) AS INTEGER) at
   FROM entries e JOIN users u ON u.id=?1 AND u.ph IN (e.a,e.b)
   WHERE e.id=?2 AND (e.id>COALESCE((SELECT cut FROM cuts WHERE uid=?1 AND ph=CASE WHEN e.a=u.ph THEN e.b ELSE e.a END),0)
    OR EXISTS(SELECT 1 FROM cutx WHERE uid=?1 AND eid=e.id))`).bind(uid,id).first();
  if(!row)return null;
  if(type==='t'){
   if(row.b!==row.owner||row.st!=='a')return null;
   const party=await q.prepare("SELECT COALESCE(NULLIF(p.n,''),u.name) name FROM users u LEFT JOIN parties p ON p.ph=u.ph AND p.uid=? WHERE u.ph=?").bind(uid,row.a).first();
   const name=party?.name||'your party';
   return {type,id,sender:party?.name,body:(row.dir==='g'?'You got '+fmt(row.amt)+' from ':'You gave '+fmt(row.amt)+' to ')+name+(row.kh?' · '+row.kh:'')};
  }
  try{row.er=JSON.parse(row.ereq||'null')}catch{return null}
  if(!(row.st==='p'&&row.b===row.owner||row.st==='a'&&(row.er?.by||row.del)===row.ph))return null;
  if(row.b===row.owner)row.dir=row.dir==='g'?'r':'g';
 }else{
  const [table]=bellSources.find(x=>x[1]===type),to=type==='o'?'a':'b',from=type==='o'?'b':'a';
  row=await q.prepare(`SELECT r.*,r.${from} ph FROM ${table} r JOIN users u ON u.ph=r.${to} WHERE u.id=? AND r.id=?`).bind(uid,id).first();
 }
 if(!row)return null;
 const l=row.ph&&await q.prepare('SELECT p.n,x.name rn FROM parties p LEFT JOIN users x ON x.ph=p.ph WHERE p.uid=? AND p.ph=?').bind(uid,row.ph).first();
 if((type==='r'||type==='k')&&!l)return null;
 const sender=l?l.n||l.rn:row.name||(type==='o'?(await q.prepare('SELECT name FROM users WHERE ph=?').bind(row.ph).first())?.name:'');
 return {type,id,sender:l?.n||l?.rn,at:row.at,note:type==='n'?row:undefined,body:type==='n'&&row.kind==='msg'?row.name:plainBell(bellContent(type,row,esc(sender||'+91 '+row.ph)))};
}
async function pushPayload(q,s,msg){
 const target=msg.ref?await bellTarget(q,s.uid,msg.ref):null;
 if(msg.ref&&(!target||target.at&&msg.at&&target.at!==msg.at))return null;
 const binding=await pushBinding(s.session);
 // Ongoing push consent and this device's matching details grant are independent
 // of API access. Limited registrations still mask details on login expiry.
 const detailed=s.details===binding&&(s.grantType==='ongoing'||s.lastSeen>=Date.now()-SIDLE);
 const body=msg.test?'Push alerts are working on this device.':'Open Bright Khata to view an update.';
 const payload={id:msg.id,title:'Bright Khata',body,at:target?.at||msg.at||Date.now(),ref:msg.ref,binding};
 const detail=target?.body||msg.detail;
 if(detailed&&detail){
  if(target?.sender)payload.sender=target.sender;
  payload.detail=detail;
  // Bound the encoded JSON, including escapes, without splitting Unicode pairs.
  const encoder=new TextEncoder();
  if(encoder.encode(JSON.stringify(payload)).length>3800){
   const chars=Array.from(detail);
   let low=0,high=Math.min(chars.length,3800);
   while(low<high){
    const mid=Math.ceil((low+high)/2);
    payload.detail=chars.slice(0,mid).join('')+'…';
    if(encoder.encode(JSON.stringify(payload)).length<=3800)low=mid;
    else high=mid-1;
   }
   payload.detail=chars.slice(0,low).join('')+'…';
  }
 }
 return payload;
}
async function drainPush(env,prefix='pq:'){
 if(!env.VAPID_PUBLIC||!env.VAPID_PRIVATE)return;
 const q=env.DB,now=Date.now(),lease=crypto.randomUUID();
 // Claim before sending. A stopped Worker leaves a recoverable lease.
 const jobs=(await q.prepare(`UPDATE meta SET v=json_set(v,'$.lease',?1,'$.next',?2)
  WHERE k IN (SELECT k FROM meta WHERE k GLOB ?3 AND json_extract(v,'$.next')<=?4
  ORDER BY k LIMIT 5) RETURNING k,v`).bind(lease,now+120000,prefix+'*',now).all()).results;
 await Promise.all(jobs.map(async ({k,v})=>{
  const j=JSON.parse(v);
  if(now-j.created<PUSH_TTL){
   const rows=await devices(q,'id=? AND uid=? AND at=?',[j.sid,j.uid,j.registered],1);
   if(rows.length)await deliver(env,rows,{id:j.ref?j.ref+':'+j.created:k,ref:j.ref,at:j.created});
  }
  await q.prepare('DELETE FROM meta WHERE k=? AND v=?').bind(k,v).run();
 }));
 return jobs.length===5;
}
async function deliver(env,rows,msg){
 // Preserve the original deadline through every retry, including direct alerts.
 msg={...msg,at:msg.at||Date.now()};
 const again=[];let n=0;
 await Promise.all(rows.map(async s=>{
  const x=await pushOne(env,s,msg);
  if(x==='ok')n++;
  else if(x==='retry')again.push({sid:s.id,uid:s.uid,registered:s.at,msg:{id:msg.id,test:!!msg.test,ref:msg.ref,at:msg.at,detail:msg.detail}});
 }));
 if(again.length){
  const result=await hub(env,'retry').fetch('https://hub/retry',{method:'POST',body:JSON.stringify(again)});
  if(!result?.ok)throw Error('Push retry unavailable');
 }
 return n;
}
async function pushSend(env,where,binds,msg){
 if(!env.VAPID_PUBLIC||!env.VAPID_PRIVATE)return 0;
 // Per-user pushes have at most five devices. Broadcasts use durable pages.
 return deliver(env,await devices(env.DB,where,binds,5),{id:crypto.randomUUID(),...msg});
}
// Each job gets an independent alarm and cursor. A page that fails can be
// retried without skipping recipients. Notification tags are stable on replay.
async function queueFanout(env,job){
 const id=crypto.randomUUID();
 const response=await hub(env,'fanout:'+id).fetch('https://hub/fanout',{method:'POST',body:JSON.stringify({...job,id,started:Date.now()})});
 if(response&&!response.ok)throw new Error('Could not schedule notification delivery');
}
async function fanoutPage(env,j){
 if(j.prefix)return drainPush(env,j.prefix);
 const q=env.DB;
 if(j.notes){
  const ids=j.notes.slice(0,4);
  const rows=(await q.prepare("SELECT id,uid,at FROM notes WHERE id IN (SELECT value FROM json_each(?)) AND kind IN ('acdue','ldue')").bind(JSON.stringify(ids)).all()).results;
  for(const x of rows)await pushSend(env,'uid=?',[x.uid],{id:'note:'+x.id,ref:'n:'+x.id,at:x.at});
  j.notes.splice(0,4);
 }else if(j.msg&&env.VAPID_PUBLIC&&env.VAPID_PRIVATE){
  const rows=await devices(q,'id>? AND at<=?',[j.after||0,j.started],10);
  await deliver(env,rows,{...j.msg,id:j.id});
  if(rows.length===10)j.after=rows.at(-1).id;else j.msg=null;
 }else j.msg=null;
 if(j.users?.length||j.pingAll){
  const rows=j.pingAll?(await q.prepare("SELECT id,rev FROM users WHERE dis=0 AND id>? ORDER BY id LIMIT 10").bind(j.lastUser||0).all()).results:
   (await q.prepare("SELECT id,rev FROM users WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(j.users.slice(0,10))).all()).results;
  await Promise.all(rows.map(x=>hub(env,x.id).fetch('https://hub/ping?r='+x.rev).catch(()=>0)));
  if(j.pingAll){if(rows.length===10)j.lastUser=rows.at(-1).id;else j.pingAll=false}
  else j.users.splice(0,10);
 }
 return !!(j.msg||j.notes?.length||j.users?.length||j.pingAll);
}
// Exponential delays capped at two hours. Provider TTL only gets the remaining time.
const RETRY=Array.from({length:19},(_,i)=>Math.min(60e3*2**i,7200e3));
const bg=async p=>{const x=p.catch(()=>0);if(WCTX)WCTX.waitUntil(x);else await x};   // run in the background after the reply when we can


// activity log: who='user' (ph = that user) or who='admin'. No amounts or notes are ever logged.
const lg=async(q,who,kind,ph,info)=>{const p=(async()=>{try{await q.prepare('INSERT INTO logs(at,who,kind,ph,info) VALUES(?,?,?,?,?)').bind(Date.now(),who,kind,ph||null,info||null).run();
 if(Math.random()<.05)await q.prepare('DELETE FROM logs WHERE id<(SELECT MAX(id)-5000 FROM logs)').run()}catch(e){}})();if(WCTX)WCTX.waitUntil(p);else await p};

// ---- Auto-migration: runs once per Worker start, safe to repeat (errors for "already exists" are ignored) ----
// ---- Khata dues: tags + notices at 4 stages (7 days, tomorrow, today, overdue) ----
// A payment settles the OLDEST due first (dated dues by due date, undated last). Notices carry only the unpaid rest.

// due date of a credit-card entry made on date d: the bill date it falls in, then the card's own due rule (same maths as the app)
const dueFrom=(a,d)=>{if(!a||a.kind!=='c'||!(a.bday>0)||!/^\d{4}-\d\d-\d\d$/.test(d||''))return null;
 const dim=(y,m)=>new Date(Date.UTC(y,m+1,0)).getUTCDate(),mk=(y,m,x)=>new Date(Date.UTC(y,m,Math.min(x,dim(y,m)))).toISOString().slice(0,10);
 const y=+d.slice(0,4),m=+d.slice(5,7)-1;let bill=mk(y,m,a.bday);if(d>bill)bill=mk(y,m+1,a.bday);
 if(a.dmode==='date'){const by=+bill.slice(0,4),bm=+bill.slice(5,7)-1;let x=mk(by,bm,a.dval||1);if(x<=bill)x=mk(by,bm+1,a.dval||1);return x}
 return new Date(Date.parse(bill+'T00:00:00Z')+(a.dval||0)*864e5).toISOString().slice(0,10)};
// Runs on every /sync (for that user) and, with a cron trigger, from scheduled() for everyone.
// Each entry + due date + stage is claimed once in dstage, so refresh, repeated calls, two devices or two requests at once never repeat a notice.
async function dueCheck(env,q,ph){const now=new Date(Date.now()+19800000),today=now.toISOString().slice(0,10),tom=new Date(now.getTime()+864e5).toISOString().slice(0,10),lim=new Date(now.getTime()+7*864e5).toISOString().slice(0,10);
 const ST="(CASE WHEN e.due<?3 THEN 'od' WHEN e.due=?3 THEN 'd0' WHEN e.due=?4 THEN 'd1' ELSE 'd7' END)";
 const g=await q.prepare("SELECT DISTINCT CASE WHEN e.a<e.b THEN e.a ELSE e.b END p1,CASE WHEN e.a<e.b THEN e.b ELSE e.a END p2,COALESCE(NULLIF(e.kh,''),'Personal') k FROM entries e WHERE "+(ph?"+e.due IS NOT NULL AND +e.due<=?1 AND (e.a=?2 OR e.b=?2)":"e.due IS NOT NULL AND e.due<=?1 AND ?2 IS NULL")+" AND e.st='a' AND e.del IS NULL AND NOT EXISTS(SELECT 1 FROM dstage s WHERE s.eid=e.id AND s.due=e.due AND s.s="+ST+") LIMIT 30").bind(lim,ph||null,today,tom).all();let n=0;
 for(const gr of g.results){
  // Compute both sides independently inside the same transaction as stage claims.
  // Each direction's running principal is reduced by all visible opposite payments.
  const key='pq:'+crypto.randomUUID()+':';
  const entries=`SELECT e.*,CASE WHEN e.due<?4 THEN 'od' WHEN e.due=?4 THEN 'd0'
    WHEN e.due=?5 THEN 'd1' ELSE 'd7' END stage FROM entries e
    WHERE ${KPR} AND ${KNM}=?3 AND e.st='a'`;
  const scope=[gr.p1,gr.p2,gr.k,today,tom,lim];
  const matching="kind='due' AND info GLOB ?1||'*' AND uid IN (SELECT id FROM users WHERE ph IN (?2,?3))";
  const owners='SELECT DISTINCT uid FROM notes WHERE '+matching;
  const args=[key,gr.p1,gr.p2];
  const statements=[
   q.prepare(`WITH base AS (${entries}), visible AS (
     SELECT u.id uid,CASE WHEN u.ph=?1 THEN ?2 ELSE ?1 END peer,
       e.id,e.amt,e.due,e.del,e.stage,(e.a=u.ph)=(e.dir='g') gave
     FROM base e JOIN users u ON u.ph IN (?1,?2)
     WHERE e.id>COALESCE((SELECT cut FROM cuts WHERE uid=u.id AND ph=CASE WHEN u.ph=?1 THEN ?2 ELSE ?1 END),0)
       OR EXISTS(SELECT 1 FROM cutx WHERE uid=u.id AND eid=e.id)
   ), running AS (
     SELECT *,SUM(amt) OVER(PARTITION BY uid,gave ORDER BY COALESCE(due,'')='',due,id)
       +SUM(amt) OVER(PARTITION BY uid,gave)-SUM(amt) OVER(PARTITION BY uid) outstanding
     FROM visible
   )
   INSERT INTO notes(uid,kind,ph,name,amt,at,info)
   SELECT uid,'due',peer,CASE WHEN gave THEN 'get' ELSE 'give' END,SUM(MIN(amt,outstanding)),?7,
     ?8||json_object('s',stage,'n',CAST(ABS(julianday(due)-julianday(?4)) AS INTEGER),'k',?3)
   FROM running r WHERE outstanding>0 AND del IS NULL AND due<>'' AND due<=?6
    AND NOT EXISTS(SELECT 1 FROM dstage d WHERE d.eid=r.id AND d.due=r.due AND d.s=r.stage)
   GROUP BY uid,peer,gave,due,stage ORDER BY due,uid RETURNING id,uid`).bind(...scope,Date.now(),key),
   q.prepare(`INSERT OR IGNORE INTO dstage(eid,due,s) SELECT id,due,stage FROM (${entries})
    WHERE del IS NULL AND due<>'' AND due<=?6`).bind(...scope),
   q.prepare('UPDATE users SET rev=rev+1 WHERE id IN ('+owners+') RETURNING id,rev').bind(...args)
  ];

  statements.push(q.prepare('UPDATE notes SET info=substr(info,length(?1)+1) WHERE '+matching).bind(...args));
  const [added,,users]=await q.batch(statements);
  if(added.results.length){
   n+=added.results.length;
   await pingRows(env,users.results);

  }
 }
 if(Math.random()<.02){try{await q.prepare('DELETE FROM dstage WHERE eid NOT IN (SELECT id FROM entries)').run();await q.prepare('DELETE FROM cutx WHERE eid NOT IN (SELECT id FROM entries)').run()}catch(e){}}
 return n}

// A bill is due today or up to three days ago (IST). Work backwards from
// each possible deadline. A 60-day offset can cross several calendar months.
function billDeadline(a,today){
 const start=Date.parse(today+'T00:00:00Z');
 for(let lag=0;lag<=3;lag++){
  const due=start-lag*864e5;
  const fixed=a.dmode==='date',bill=new Date(due-(fixed?0:a.dval)*864e5);
  const end=new Date(Date.UTC(bill.getUTCFullYear(),bill.getUTCMonth()+1,0)).getUTCDate();
  if(bill.getUTCDate()===Math.min(end,fixed?(a.dval||1):a.bday))return new Date(due).toISOString().slice(0,10);
 }
 return null;
}
// Cron scans by row id and checkpoints after each completed page. A user's
// own sync runs independently. Never let paid accounts occupy a fixed prefix.
async function reminderPages(q,uid,key,select,handle){
 const size=512;
 let after=uid?0:Number((await q.prepare('SELECT v FROM meta WHERE k=?').bind(key).first())?.v||0),n=0;
 for(let page=0;page<(uid?1:2);page++){
  const filter=uid?' AND uid=?':'';
  const stmt=q.prepare(select+' AND id>?'+filter+' ORDER BY id LIMIT '+size);
  const rows=(await (uid?stmt.bind(after,uid):stmt.bind(after)).all()).results;
  if(rows.length)n+=await handle(rows);
  if(uid)break;
  const next=rows.length===size?rows.at(-1).id:0;
  if(after!==next)await q.prepare('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(key,String(next)).run();
  if(!next)break;
  after=next;
 }
 return n;
}
// Inside one D1 transaction insert only still-due notices, mark their exact
// sources, and bump revisions. The temporary marker never leaves the batch.
// A failed insert rolls the whole page back and leaves the cursor unchanged.
async function saveReminders(env,q,items,card,today){
 if(!items.length)return 0;
 const tag=crypto.randomUUID()+':',ids=JSON.stringify(items);
 const insert=card?q.prepare(`WITH bills AS (
   SELECT a.id,a.uid,a.name,MAX(0,-MIN(a.ob,0)+COALESCE(SUM(
    CASE l.dir WHEN 'o' THEN l.amt WHEN 'i' THEN -l.amt ELSE 0 END),0)) AS amount
   FROM json_each(?1) i JOIN laccts a ON a.id=json_extract(i.value,'$[0]')
   LEFT JOIN lentries l ON l.uid=a.uid AND l.acc=a.id AND l.pend=0
   WHERE a.dued IS NOT json_extract(i.value,'$[1]') AND a.bday=json_extract(i.value,'$[2]')
    AND a.dmode=json_extract(i.value,'$[3]') AND a.dval=json_extract(i.value,'$[4]')
    AND (a.kind='c' OR a.ob<0) GROUP BY a.id
  ) INSERT INTO notes(uid,kind,ph,name,amt,at,info)
   SELECT uid,'acdue','',name,amount,?2,?3||id FROM bills WHERE amount>0
   RETURNING id,uid,kind,name,amt`).bind(ids,Date.now(),tag):
  q.prepare(`INSERT INTO notes(uid,kind,ph,name,amt,at,info)
   SELECT uid,'ldue','',dir,amt,?2,?3||id FROM lentries
   WHERE id IN (SELECT value FROM json_each(?1)) AND dued=0 AND due IS NOT NULL AND due<=?4
   RETURNING id,uid,kind,name,amt`).bind(ids,Date.now(),tag,today);
 // At most one page of rows has been inserted since the transaction began.
 const matching="id IN (SELECT id FROM notes ORDER BY id DESC LIMIT 512) AND info GLOB ?1||'*'";
 const owners='SELECT DISTINCT uid FROM notes WHERE '+matching;
 const sources='SELECT CAST(substr(info,length(?1)+1) AS INTEGER) FROM notes WHERE '+matching;
 const mark=card?q.prepare(`UPDATE laccts SET dued=json_extract(i.value,'$[1]') FROM json_each(?2) i
   WHERE laccts.id=json_extract(i.value,'$[0]') AND laccts.id IN (${sources})`).bind(tag,ids):
   q.prepare('UPDATE lentries SET dued=1 WHERE id IN ('+sources+')').bind(tag);

 const [added,,users]=await q.batch([insert,mark,
  q.prepare('UPDATE users SET rev=rev+1 WHERE id IN ('+owners+') RETURNING id,rev').bind(tag),

  q.prepare('UPDATE notes SET info=NULL WHERE '+matching).bind(tag)
 ]);

 if(users.results.length>4){wakeBell(env);await bg(queueFanout(env,{users:users.results.map(x=>x.id)}))}
 else await pingRows(env,users.results);
 return added.results.length;
}
async function acctDueCheck(env,q,uid){
 const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
 return reminderPages(q,uid,'billCursor',"SELECT id,bday,dmode,dval,dued FROM laccts WHERE bday>0 AND (kind='c' OR ob<0)",rows=>{
  const items=[];
  for(const a of rows){
   const best=billDeadline(a,today);
   if(best&&best!==a.dued)items.push([a.id,best,a.bday,a.dmode,a.dval]);
  }
  return saveReminders(env,q,items,true,today);
 });
}
async function ledgerDueCheck(env,q,uid){
 const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
 return reminderPages(q,uid,'ledgerCursor',"SELECT id FROM lentries WHERE due IS NOT NULL AND due<='"+today+"' AND dued=0",
  rows=>saveReminders(env,q,rows.map(x=>x.id),false,today));
}

const paise=value=>Number.isSafeInteger(value)?value:NaN;
const MIG=[
"CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,ph TEXT NOT NULL UNIQUE,name TEXT NOT NULL,salt TEXT,pw TEXT,tok TEXT,rev INTEGER NOT NULL DEFAULT 1)",
"CREATE TABLE IF NOT EXISTS parties(id INTEGER PRIMARY KEY AUTOINCREMENT,uid INTEGER NOT NULL,ph TEXT NOT NULL,n TEXT,UNIQUE(uid,ph))",
"CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY AUTOINCREMENT,a TEXT NOT NULL,b TEXT NOT NULL,amt INTEGER NOT NULL,dir TEXT NOT NULL,note TEXT,d TEXT NOT NULL,st TEXT NOT NULL,del TEXT)",
"CREATE TABLE IF NOT EXISTS cuts(uid INTEGER NOT NULL,ph TEXT NOT NULL,cut INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(uid,ph))",   // hides a deleted party's old entries from ONE user
"CREATE TABLE IF NOT EXISTS resets(id INTEGER PRIMARY KEY AUTOINCREMENT,ph TEXT NOT NULL,name TEXT,at INTEGER NOT NULL,done INTEGER NOT NULL DEFAULT 0)", // forgot-password requests
"ALTER TABLE users ADD COLUMN upi TEXT",
"CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY AUTOINCREMENT,uid INTEGER NOT NULL,kind TEXT NOT NULL,ph TEXT,name TEXT,amt INTEGER,at INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0)",   // bell notifications: kind del / pay
"CREATE TABLE IF NOT EXISTS blocks(uid INTEGER NOT NULL,ph TEXT NOT NULL,PRIMARY KEY(uid,ph))",   // uid has blocked ph
"ALTER TABLE users ADD COLUMN dis INTEGER NOT NULL DEFAULT 0",   // 1 = disabled by admin
"ALTER TABLE users ADD COLUMN created INTEGER",
"ALTER TABLE users ADD COLUMN lastin INTEGER",
"CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY AUTOINCREMENT,at INTEGER NOT NULL,who TEXT NOT NULL,kind TEXT NOT NULL,ph TEXT,info TEXT)",
"CREATE TABLE IF NOT EXISTS ledgers(uid INTEGER PRIMARY KEY,ob INTEGER NOT NULL DEFAULT 0,od TEXT)",   // personal ledger: existing (opening) balance, one per user
"CREATE TABLE IF NOT EXISTS lentries(id INTEGER PRIMARY KEY AUTOINCREMENT,uid INTEGER NOT NULL,dir TEXT NOT NULL,amt INTEGER NOT NULL,cat TEXT,note TEXT,d TEXT NOT NULL)",   // dir i = money in, o = money out; private to the user
"CREATE INDEX IF NOT EXISTS lentries_uid ON lentries(uid)",
"CREATE TABLE IF NOT EXISTS laccts(id INTEGER PRIMARY KEY AUTOINCREMENT,uid INTEGER NOT NULL,name TEXT NOT NULL,kind TEXT NOT NULL DEFAULT 'b',ob INTEGER NOT NULL DEFAULT 0)",   // my bank accounts / credit cards (kind b = bank, c = card; ob = existing balance, negative = I owe)
"CREATE INDEX IF NOT EXISTS laccts_uid ON laccts(uid)",
"ALTER TABLE lentries ADD COLUMN acc INTEGER NOT NULL DEFAULT 0",
"ALTER TABLE resets ADD COLUMN tp TEXT",            // temporary password (shown to the user, matched by admin against their SMS)
"ALTER TABLE resets ADD COLUMN acc INTEGER NOT NULL DEFAULT 0",   // 1 = admin accepted after checking the SMS
"ALTER TABLE users ADD COLUMN tmp INTEGER NOT NULL DEFAULT 0",
"ALTER TABLE resets ADD COLUMN auto INTEGER NOT NULL DEFAULT 0",
"ALTER TABLE entries ADD COLUMN kh TEXT",
"ALTER TABLE entries ADD COLUMN ereq TEXT",   // pending edit request (JSON: by, amt, d, due, note, ln); applies only after the other side accepts
"ALTER TABLE entries ADD COLUMN due TEXT",   // due date (YYYY-MM-DD): both users get a bell notice on this day
"CREATE TABLE IF NOT EXISTS dues(eid INTEGER PRIMARY KEY)",   // entries whose due notice was already sent
"CREATE INDEX IF NOT EXISTS entries_due ON entries(due)",
"ALTER TABLE notes ADD COLUMN info TEXT",
"CREATE TABLE IF NOT EXISTS khren(id INTEGER PRIMARY KEY AUTOINCREMENT,a TEXT NOT NULL,b TEXT NOT NULL,f TEXT NOT NULL,t TEXT NOT NULL,at INTEGER NOT NULL)",
"CREATE TABLE IF NOT EXISTS khdel(id INTEGER PRIMARY KEY AUTOINCREMENT,a TEXT NOT NULL,b TEXT NOT NULL,k TEXT NOT NULL,at INTEGER NOT NULL)",   // pending khata delete requests (a asked b to agree to delete khata k)
"ALTER TABLE lentries ADD COLUMN due TEXT",
"ALTER TABLE laccts ADD COLUMN bday INTEGER NOT NULL DEFAULT 0",
"ALTER TABLE laccts ADD COLUMN dmode TEXT NOT NULL DEFAULT 'days'",
"ALTER TABLE laccts ADD COLUMN dval INTEGER NOT NULL DEFAULT 0",
"ALTER TABLE laccts ADD COLUMN dued TEXT",
"ALTER TABLE lentries ADD COLUMN dued INTEGER NOT NULL DEFAULT 0",
"ALTER TABLE lentries ADD COLUMN eid INTEGER",   // khata entry this ledger row is linked to (edit/delete follow it)
"CREATE INDEX IF NOT EXISTS lentries_eid ON lentries(eid)",
"CREATE TABLE IF NOT EXISTS push_subs(id INTEGER PRIMARY KEY AUTOINCREMENT,uid INTEGER NOT NULL,ep TEXT NOT NULL UNIQUE,p TEXT NOT NULL,a TEXT NOT NULL,at INTEGER NOT NULL)",
"CREATE INDEX IF NOT EXISTS push_uid ON push_subs(uid)",
"ALTER TABLE cuts ADD COLUMN old INTEGER NOT NULL DEFAULT 0",   // 1 = the other side shared the old (deleted) khata with me, read-only
"CREATE TABLE IF NOT EXISTS oldreq(id INTEGER PRIMARY KEY AUTOINCREMENT,a TEXT NOT NULL,b TEXT NOT NULL,at INTEGER NOT NULL)",
"CREATE TABLE IF NOT EXISTS rl(k TEXT PRIMARY KEY,n INTEGER NOT NULL,t INTEGER NOT NULL)",
"CREATE TABLE IF NOT EXISTS consents(id INTEGER PRIMARY KEY AUTOINCREMENT,ph TEXT NOT NULL,v TEXT NOT NULL,at INTEGER NOT NULL)",
"CREATE TABLE IF NOT EXISTS khbin(id INTEGER PRIMARY KEY AUTOINCREMENT,a TEXT NOT NULL,b TEXT NOT NULL,k TEXT NOT NULL,at INTEGER NOT NULL,n INTEGER NOT NULL DEFAULT 0,ent TEXT NOT NULL)",
"ALTER TABLE users ADD COLUMN tfs TEXT",                          // 2FA secret (Google Authenticator), sealed with TFA_KEY when that secret is set
"ALTER TABLE users ADD COLUMN tfon INTEGER NOT NULL DEFAULT 0",   // 1 = 2FA is on: sign in needs a code too
"ALTER TABLE users ADD COLUMN tfl INTEGER NOT NULL DEFAULT 0",    // last used 30-second step, so one code cannot be used twice
"CREATE TABLE IF NOT EXISTS tfreq(id INTEGER PRIMARY KEY AUTOINCREMENT,ph TEXT NOT NULL,name TEXT,at INTEGER NOT NULL,tp TEXT NOT NULL,acc INTEGER NOT NULL DEFAULT 0,auto INTEGER NOT NULL DEFAULT 0,done INTEGER NOT NULL DEFAULT 0)",
"ALTER TABLE users ADD COLUMN gsub TEXT",   // Google account id (sub) linked to this user
"ALTER TABLE users ADD COLUMN gem TEXT",   // Google account email, for reference only
"ALTER TABLE users ADD COLUMN gonly INTEGER NOT NULL DEFAULT 0",   // 1 = account made with Google and no password set yet (Google is its only sign in)
"ALTER TABLE users ADD COLUMN gre INTEGER NOT NULL DEFAULT 0",   // admin unlinked the old Google: a new Gmail may link until this time (ms)
"ALTER TABLE users ADD COLUMN grm TEXT",   // the only Gmail allowed to link during that window
"CREATE UNIQUE INDEX IF NOT EXISTS ux_users_gsub ON users(gsub)",
"CREATE TABLE IF NOT EXISTS sess(h TEXT PRIMARY KEY,uid INTEGER NOT NULL,at INTEGER NOT NULL,seen INTEGER NOT NULL,dev TEXT)",   // signed-in devices (token hash)
"CREATE INDEX IF NOT EXISTS sess_uid ON sess(uid)",
"CREATE TABLE IF NOT EXISTS wst(h TEXT PRIMARY KEY,uid INTEGER NOT NULL,exp INTEGER NOT NULL)"];   // one-time 60-second tickets for the live (websocket) connection   // 2FA-off requests: the admin turns 2FA off after checking the user   // deleted khatas kept 15 days so the admin can restore them   // a asked b to share the old khata   // pending khata rename requests (a asked b to agree: f -> t)   // info: what changed in an edited entry (JSON)   // khata (ledger) name inside a party; empty = Personal   // 1 = accepted automatically from the admin phone's SMS forwarder   // 1 = signed in with a temporary password, must set a new one   // acc 0 = Cash / Other (the old single existing balance)   // uid has blocked ph
MIG.push('ALTER TABLE users ADD COLUMN tpw TEXT','ALTER TABLE users ADD COLUMN tpx INTEGER NOT NULL DEFAULT 0');
MIG.push('CREATE TABLE IF NOT EXISTS dstage(eid INTEGER NOT NULL,due TEXT NOT NULL,s TEXT NOT NULL,PRIMARY KEY(eid,due,s))',   // due notices already sent: one row per entry + due date + stage
 "INSERT OR IGNORE INTO dstage(eid,due,s) SELECT e.id,e.due,x.s FROM entries e JOIN (SELECT 'd0' s UNION ALL SELECT 'od' UNION ALL SELECT 'd1' UNION ALL SELECT 'd7') x WHERE e.due IS NOT NULL AND (e.due<date('now') OR e.id IN (SELECT eid FROM dues))");   // dues the old system already noticed (and old overdue ones) stay quiet: no flood of new notices   // admin temporary password (hash) and its expiry, only for linking Google
MIG.push('CREATE INDEX IF NOT EXISTS entries_ab ON entries(a,b)','CREATE INDEX IF NOT EXISTS entries_ba ON entries(b,a)','CREATE INDEX IF NOT EXISTS notes_uid ON notes(uid,id)','CREATE INDEX IF NOT EXISTS parties_ph ON parties(ph)','CREATE INDEX IF NOT EXISTS users_ph ON users(ph)','CREATE INDEX IF NOT EXISTS blocks_ph ON blocks(ph)');   // the lookups every screen load does were scanning whole tables
MIG.push('ALTER TABLE users ADD COLUMN lv INTEGER NOT NULL DEFAULT 0');   // ledger version: goes up by itself (triggers below) on every change to my ledger, so /sync can skip it when nothing changed
for(const[t,ins,upd]of[['lentries','dir,amt,cat,note,d,acc,due,eid',0],['laccts','name,kind,ob,bday,dmode,dval',0],['ledgers','ob,od',0]]){const n='lv_'+t.slice(0,3);
 MIG.push(`CREATE TRIGGER IF NOT EXISTS ${n}_i AFTER INSERT ON ${t} BEGIN UPDATE users SET lv=lv+1 WHERE id=NEW.uid; END`,`CREATE TRIGGER IF NOT EXISTS ${n}_u AFTER UPDATE OF ${ins} ON ${t} BEGIN UPDATE users SET lv=lv+1 WHERE id=NEW.uid; END`,`CREATE TRIGGER IF NOT EXISTS ${n}_d AFTER DELETE ON ${t} BEGIN UPDATE users SET lv=lv+1 WHERE id=OLD.uid; END`)}
MIG.push('CREATE TABLE IF NOT EXISTS cutx(uid INTEGER NOT NULL,eid INTEGER NOT NULL,PRIMARY KEY(uid,eid))','CREATE INDEX IF NOT EXISTS cutx_eid ON cutx(eid)');   // entries the other side shared back to ONE user, although they are older than that user's cut
MIG.push('ALTER TABLE laccts ADD COLUMN isdef INTEGER NOT NULL DEFAULT 0','ALTER TABLE lentries ADD COLUMN own INTEGER NOT NULL DEFAULT 0','CREATE TRIGGER IF NOT EXISTS lv_acc_dflt AFTER UPDATE OF isdef ON laccts BEGIN UPDATE users SET lv=lv+1 WHERE id=NEW.uid; END');   // isdef: my default account; own=1: I changed this Ledger row by hand, so it no longer follows its Khatabook entry
MIG.push('ALTER TABLE lentries ADD COLUMN pend INTEGER NOT NULL DEFAULT 0','CREATE TRIGGER IF NOT EXISTS lv_len_pend AFTER UPDATE OF pend ON lentries BEGIN UPDATE users SET lv=lv+1 WHERE id=NEW.uid; END');   // pend=1: a Khatabook entry waiting for the user to pick an account (not counted in balances)
MIG.push('ALTER TABLE lentries ADD COLUMN transfer_id TEXT',
 'CREATE UNIQUE INDEX IF NOT EXISTS transfer_leg ON lentries(uid,transfer_id,dir) WHERE transfer_id IS NOT NULL',
 'ALTER TABLE users ADD COLUMN vv INTEGER NOT NULL DEFAULT 0');
MIG.push('CREATE TABLE IF NOT EXISTS receipts(uid INTEGER NOT NULL,op TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(uid,op))');
// A classification belongs to one posted row and disappears with it.
MIG.push('ALTER TABLE lentries ADD COLUMN expense TEXT',
 'CREATE TRIGGER IF NOT EXISTS lv_expense AFTER UPDATE OF expense ON lentries WHEN NEW.expense IS NOT OLD.expense BEGIN UPDATE users SET lv=lv+1 WHERE id=NEW.uid; END');
const MIGV='31';   // bump this whenever you add a line to MIG
// change log: ONE row per entry (a delete stays as a tombstone). users.vv changes when WHAT I may see changes, which forces a full sync.
const DELTA=['CREATE TABLE IF NOT EXISTS chg(seq INTEGER PRIMARY KEY AUTOINCREMENT,eid INTEGER NOT NULL UNIQUE,a TEXT NOT NULL,b TEXT NOT NULL)','CREATE INDEX IF NOT EXISTS chg_a ON chg(a,seq)','CREATE INDEX IF NOT EXISTS chg_b ON chg(b,seq)',
 ...[['i','INSERT','NEW'],['u','UPDATE','NEW'],['d','DELETE','OLD']].map(([n,op,r])=>`CREATE TRIGGER IF NOT EXISTS dx_e${n} AFTER ${op} ON entries BEGIN DELETE FROM chg WHERE eid=${r}.id; INSERT INTO chg(eid,a,b) VALUES(${r}.id,${r}.a,${r}.b); END`),
 ...['cuts','cutx','parties'].flatMap(t=>(t==='parties'?[['d','DELETE','OLD']]:[['i','INSERT','NEW'],['u','UPDATE','NEW'],['d','DELETE','OLD']]).map(([n,op,r])=>`CREATE TRIGGER IF NOT EXISTS dx_${t}_${n} AFTER ${op} ON ${t} BEGIN UPDATE users SET vv=vv+1 WHERE id=${r}.uid; END`))];
let DOK=false;
let ready=0,LVOK=false;const init=async(q,env)=>{if(ready)return;const M={};
 await q.prepare('CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT)').run();
 for(const r of (await q.prepare("SELECT k,v FROM meta WHERE k NOT GLOB 'move:*' AND k NOT GLOB 'khrestored:*' AND k NOT GLOB 'ps:*' AND k NOT GLOB 'px:*' AND k NOT GLOB 'pq:*' AND k NOT GLOB 'pe:*' AND k NOT GLOB 'pd:*'").all()).results)M[r.k]=r.v;
 const mf=k=>M[k]===undefined?null:{v:M[k]};let m0=mf('mig');   // all the 'already done' flags in ONE query
 if(m0&&Number(m0.v)>Number(MIGV))throw new Error('Database schema is newer than this Worker');
 if(!m0||m0.v!==MIGV){
  // Skip existing columns only. Any other schema error must prevent the version stamp.
  const tables=[...new Set(MIG.filter(x=>x.startsWith('ALTER TABLE')).map(x=>x.split(' ')[2]))];
  const info=await q.batch(tables.map(t=>q.prepare('PRAGMA table_info('+t+')')));
  const existing=new Set(info.flatMap((r,i)=>r.results.map(c=>tables[i]+'.'+c.name)));
  const pending=MIG.filter(sql=>{
   const col=/^ALTER TABLE (\w+) ADD COLUMN (\w+)/.exec(sql);
   if(col)return !existing.has(col[1]+'.'+col[2]);
   // Do not mark previously unsent notifications as sent during a schema upgrade.
   return !(m0&&Number(m0.v)>=28&&sql.startsWith('INSERT OR IGNORE INTO dstage'));
  });
  await q.batch([...pending,...DELTA,
   'SELECT u.id,u.ph,u.name,u.salt,u.pw,u.tok,u.rev,p.id,p.uid,p.ph,p.n,e.id,e.a,e.b,e.amt,e.dir,e.note,e.d,e.st,e.del FROM users u,parties p,entries e LIMIT 0',
   'UPDATE users SET rev=rev+1,lv=lv+1'
  ].map(sql=>q.prepare(sql)).concat(q.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('mig',?)").bind(MIGV)))}
 if(!mf('master1'))await q.batch([...deletionSchema.map(sql=>q.prepare(sql)),q.prepare("INSERT OR IGNORE INTO meta(k,v) VALUES('master1','1')")]);
 try{if(!mf('idx1')){for(const t of ['khren','khdel','oldreq'])for(const c of ['a','b'])await q.prepare(`CREATE INDEX IF NOT EXISTS ${t}_${c} ON ${t}(${c})`).run();await q.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('idx1','1')").run()}}catch(e){}   // ONE TIME: /sync was scanning these three tables
 try{const f=mf('oldshare');if(!f){   // ONE TIME: every old view-only copy becomes a normal khata (no new accept needed); old waiting requests (old rules) are dropped
  await q.prepare("INSERT OR IGNORE INTO cutx(uid,eid) SELECT c.uid,e.id FROM cuts c JOIN users ua ON ua.id=c.uid JOIN entries e ON ((e.a=ua.ph AND e.b=c.ph) OR (e.a=c.ph AND e.b=ua.ph)) WHERE c.old=1 AND e.st='a' AND e.id<=c.cut AND e.id>COALESCE((SELECT c2.cut FROM cuts c2 JOIN users yb ON yb.id=c2.uid WHERE yb.ph=c.ph AND c2.ph=ua.ph),0)").run();
  await q.prepare('UPDATE cuts SET old=0 WHERE old=1').run();await q.prepare('DELETE FROM oldreq').run();
  await q.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('oldshare','1')").run();await q.prepare('UPDATE users SET rev=rev+1').run()}}catch(e){}
 try{const f=mf('tokh');if(!f){const rs=await q.prepare("SELECT id,tok FROM users WHERE length(tok)=72").all();for(const x of rs.results)await q.prepare('UPDATE users SET tok=? WHERE id=?').bind(await th(x.tok),x.id).run();await q.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('tokh','1')").run()}}catch(e){}
 try{const f=mf('sess1');if(!f){await q.prepare("INSERT OR IGNORE INTO sess(h,uid,at,seen) SELECT tok,id,?1,?1 FROM users WHERE tok IS NOT NULL AND length(tok)=64").bind(Date.now()).run();await q.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('sess1','1')").run()}}catch(e){}   // everyone already signed in stays signed in
try{const f=mf('duredo');if(!f){   // ONE TIME: every old due date is replaced by the new rule. Card entries get their date from the card; all other entries have none. Old dates are kept in duebak.
  await q.prepare("CREATE TABLE IF NOT EXISTS dstage(eid INTEGER NOT NULL,due TEXT NOT NULL,s TEXT NOT NULL,PRIMARY KEY(eid,due,s))").run();
  await q.prepare("CREATE TABLE IF NOT EXISTS duebak(eid INTEGER PRIMARY KEY,due TEXT)").run();
  await q.prepare("INSERT OR IGNORE INTO duebak(eid,due) SELECT id,due FROM entries WHERE due IS NOT NULL").run();
  await q.prepare("UPDATE entries SET due=NULL WHERE due IS NOT NULL").run();
  const rs=await q.prepare("SELECT e.id,e.d,a.kind,a.bday,a.dmode,a.dval FROM entries e JOIN lentries l ON l.eid=e.id AND l.dir='o' JOIN laccts a ON a.id=l.acc AND a.uid=l.uid WHERE a.kind='c' AND a.bday>0").all(),ups=[];
  for(const r of rs.results){const d=dueFrom(r,r.d);if(d)ups.push([r.id,d])}
  for(let i=0;i<ups.length;i+=50)await q.batch(ups.slice(i,i+50).map(u=>q.prepare('UPDATE entries SET due=?1 WHERE id=?2').bind(u[1],u[0])));
  await q.prepare("INSERT OR IGNORE INTO dstage(eid,due,s) SELECT e.id,e.due,x.s FROM entries e JOIN (SELECT 'd0' s UNION ALL SELECT 'od' UNION ALL SELECT 'd1' UNION ALL SELECT 'd7') x WHERE e.due IS NOT NULL AND e.due<?1").bind(new Date(Date.now()+19800000).toISOString().slice(0,10)).run();   // dues already past are not announced again
  await q.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('duredo','1')").run();await q.prepare('UPDATE users SET rev=rev+1').run()}}catch(e){}
 if(env&&env.TFA_KEY){try{const f=mf('tfseal');if(!f){const rs=await q.prepare("SELECT id,tfs FROM users WHERE tfs LIKE 'p:%'").all();for(const x of rs.results)await q.prepare('UPDATE users SET tfs=? WHERE id=?').bind(await tfSeal(env,x.tfs.slice(2)),x.id).run();await q.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('tfseal','1')").run()}}catch(e){}}   // once TFA_KEY is set, old plain 2FA secrets get encrypted
 try{const t=await q.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'lv%'").first();LVOK=!!t&&t.n>=9}catch(e){LVOK=false}   // only skip the ledger when the triggers really exist
 try{if(!mf('delta1')){for(const x of DELTA)await q.prepare(x).run();await q.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('delta1','1')").run()}
  const t=await q.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'dx!_%' ESCAPE '!'").first();DOK=!!t&&t.n>=10}catch(e){DOK=false}
 // Additive owner controls. Install as one batch so a failed trigger cannot
 // leave an unrecorded write path. The base schema remains readable by v31.
 if(!mf('controls1')){
  const history=(table,fields,owner,editor)=>{
   const json=side=>"json_object("+fields.map(k=>"'"+k+"',"+side+"."+k).join(',')+")";
   return `CREATE TRIGGER IF NOT EXISTS capture_${table} AFTER UPDATE OF ${fields.join(',')} ON ${table}
    WHEN ${fields.map(k=>'OLD.'+k+' IS NOT NEW.'+k).join(' OR ')}
    BEGIN INSERT INTO edit_log(uid,scope,tid,at,prior,current,editor)
     SELECT id,'${table}',NEW.id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER),
      ${json('OLD')},${json('NEW')},${editor} FROM users WHERE ${owner}; END`;
  };
  await q.batch([
   // Only derived sync cursors expire. Never prune transactions or edit history.
   'CREATE TABLE IF NOT EXISTS ledger_changes(uid INTEGER,seq INTEGER,lid INTEGER,PRIMARY KEY(uid,seq))',
   ...['INSERT','UPDATE','DELETE'].map(action=>{
    const row=action==='DELETE'?'OLD':'NEW';
    return `CREATE TRIGGER IF NOT EXISTS changes_${action} AFTER ${action} ON lentries BEGIN
      INSERT INTO ledger_changes SELECT ${row}.uid,COALESCE(MAX(seq),0)+1,${row}.id FROM ledger_changes WHERE uid=${row}.uid;
      DELETE FROM ledger_changes WHERE uid=${row}.uid AND seq<=(SELECT max(seq)-512 FROM ledger_changes WHERE uid=${row}.uid);
    END`;
   }),
   'CREATE TABLE IF NOT EXISTS opening_dates(account INTEGER PRIMARY KEY,od TEXT NOT NULL)',
   'CREATE TABLE IF NOT EXISTS upi_hidden(uid INTEGER,peer TEXT,PRIMARY KEY(uid,peer))',
   // Actor context exists only inside a serialized D1 batch. Never take
   // identity from a submitted name, phone or client-side timestamp.
   'CREATE TABLE IF NOT EXISTS edit_actor(eid INTEGER PRIMARY KEY,actor INTEGER NOT NULL)',
   'CREATE TABLE IF NOT EXISTS edit_log(id INTEGER PRIMARY KEY,uid INTEGER,scope TEXT,tid INTEGER,at INTEGER,prior TEXT,current TEXT,editor TEXT)',
   'CREATE INDEX IF NOT EXISTS edit_owner ON edit_log(uid,scope,tid,id)',
   history('lentries',['amt','dir','d','due','note','acc','expense','cat'],'id=NEW.uid',"CASE WHEN NEW.eid IS NULL THEN 'You' WHEN EXISTS(SELECT 1 FROM edit_actor WHERE eid=NEW.eid) THEN CASE WHEN id=(SELECT actor FROM edit_actor WHERE eid=NEW.eid) THEN 'You' ELSE 'Party' END END"),
   history('entries',['amt','dir','d','due','note','kh'],'ph IN (NEW.a,NEW.b)',"CASE WHEN EXISTS(SELECT 1 FROM edit_actor WHERE eid=NEW.id) THEN CASE WHEN id=(SELECT actor FROM edit_actor WHERE eid=NEW.id) THEN 'You' ELSE 'Party' END END"),
   'CREATE TRIGGER IF NOT EXISTS clean_owner AFTER DELETE ON users BEGIN DELETE FROM ledger_changes WHERE uid=OLD.id; DELETE FROM edit_log WHERE uid=OLD.id; DELETE FROM upi_hidden WHERE uid=OLD.id; END',
   'CREATE TRIGGER IF NOT EXISTS clean_open AFTER DELETE ON laccts BEGIN DELETE FROM opening_dates WHERE account=OLD.id; END',
   "INSERT OR IGNORE INTO meta(k,v) VALUES('controls1','1')"
  ].map(sql=>q.prepare(sql)));
 }
 // Encryption keys are never included in sync, exports or cached snapshots.
 if(!mf('pending1'))await q.batch([
  'CREATE TABLE IF NOT EXISTS pending_keys(uid INTEGER PRIMARY KEY,secret TEXT NOT NULL)',
  'CREATE TRIGGER IF NOT EXISTS clean_pending AFTER DELETE ON users BEGIN DELETE FROM pending_keys WHERE uid=OLD.id; END',
  "INSERT OR IGNORE INTO meta(k,v) VALUES('pending1','1')"
 ].map(sql=>q.prepare(sql)));
 if(!mf('roll1'))await q.batch(rollupSchema().map(sql=>q.prepare(sql)));
 if(!mf('pages1'))await q.batch([
  'CREATE INDEX IF NOT EXISTS ledger_seek ON lentries(uid,d DESC,id DESC)',
  "INSERT OR IGNORE INTO meta(k,v) VALUES('pages1','1')"
 ].map(sql=>q.prepare(sql)));
 // Install separately from financial migrations. Retry on a later request on failure.
 if(!mf('bellPush1'))try{
  await q.batch([...bellTriggers.map(x=>q.prepare(x)),q.prepare("INSERT OR IGNORE INTO meta(k,v) VALUES('bellPush1','1')")]);
 }catch{console.error('Bell delivery triggers unavailable');return}
 ready=1};
const admSign=async(env,exp)=>{const k=await crypto.subtle.importKey('raw',new TextEncoder().encode('adm-session|'+env.ADMIN_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign']);return b64u(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode('adm|'+exp)))};
const admTok=async env=>{const exp=Date.now()+18e5;return exp+'.'+await admSign(env,exp)};   // the key itself is only used to sign in; every other admin call carries this 30-minute token
const admOk=async(env,t)=>{const[e,x]=String(t||'').split('.');if(!(+e>Date.now())||!x)return false;return safeEq(x,await admSign(env,+e))};
const safeEq=(a,b)=>{a=String(a);b=String(b);let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0};
const TMPMS=864e5;   // (the old forgot-password SMS flow is turned off)
const tcode=()=>{const A='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',r=crypto.getRandomValues(new Uint8Array(8));return[...r].map(x=>A[x%A.length]).join('')};
// an accepted, unused, unexpired temporary password for this mobile that matches what was typed
const findTemp=async(q,ph,pw)=>{return null;   // temporary passwords are turned off
 const t=String(pw||'').trim().toUpperCase();if(t.length<6)return null;
 const r=await q.prepare('SELECT id,tp FROM resets WHERE ph=? AND acc=1 AND done=0 AND tp IS NOT NULL AND at>?').bind(ph,Date.now()-TMPMS).all();return r.results.find(x=>safeEq(x.tp,t))||null};
const EQ="SELECT e.*,EXISTS(SELECT 1 FROM blocks k WHERE (k.uid=?3 AND k.ph=CASE WHEN e.a=?2 THEN e.b ELSE e.a END) OR (k.ph=?2 AND k.uid=(SELECT id FROM users WHERE ph=CASE WHEN e.a=?2 THEN e.b ELSE e.a END))) _bk,(SELECT id FROM users WHERE ph=CASE WHEN e.a=?2 THEN e.b ELSE e.a END) _oid FROM entries e WHERE e.id=?1 AND (e.a=?2 OR e.b=?2)";
const PGQ="SELECT CASE WHEN o.id IS NULL THEN 1 WHEN c.cut IS NULL OR c.cut<e.id THEN 0 WHEN EXISTS(SELECT 1 FROM cutx WHERE uid=o.id AND eid=e.id) THEN 0 ELSE 1 END g FROM entries e LEFT JOIN users o ON o.ph=CASE WHEN e.a=?2 THEN e.b ELSE e.a END LEFT JOIN cuts c ON c.uid=o.id AND c.ph=?2 WHERE e.id=?1 AND (e.a=?2 OR e.b=?2)";   // same answer as peerGone(), in the same database trip as the entry lookup
const revQ=(q,x,y)=>q.prepare('UPDATE users SET rev=rev+1 WHERE ph IN (?,?) RETURNING id,rev').bind(x,y);
const KNM="COALESCE(NULLIF(kh,''),'Personal')",KPR='((a=?1 AND b=?2) OR (a=?2 AND b=?1))';
const LNB="(CASE WHEN instr(note,' · ')>0 THEN substr(note,1,instr(note,' · ')-1) ELSE note END)";   // the party part of a linked Ledger note ('Party · note')
const lf=(q,eid,amt,d,nt,guard=false)=>q.prepare("UPDATE lentries SET amt=?1,d=?2,note=substr(CASE WHEN ?3<>'' THEN "+LNB+"||' · '||?3 ELSE "+LNB+" END,1,60) WHERE eid=?4 AND own=0"+(guard?' AND changes()=1':'')).bind(amt,d,nt,eid);   // linked Ledger rows follow an edited Khatabook entry, unless I changed that row by hand
const khApply=(q,x,y,f,t)=>q.prepare('UPDATE entries SET kh=?3 WHERE '+KPR+' AND '+KNM+'=?4').bind(x,y,t.toLowerCase()==='personal'?null:t,f).run();   // rename a khata for both sides
// Preserve existing archives. The 15-day limit governs availability for restore.
// Permanent purging requires an approved retention plan, independent of reads.
const KBIN=15*864e5;
const binFields={
 entries:'id,a,b,amt,dir,note,d,st,del,kh,ereq,due',
 lentries:'id,uid,dir,amt,cat,note,d,acc,due,dued,eid,own,pend,transfer_id,expense',
 cutx:'uid,eid',dues:'eid',dstage:'eid,due,s'
};
// Additive schema-31 extension. Context exists only inside a serialized D1 batch.
// Audit rows and financial intents are private. Neither is part of /sync or admin lists.
const deletionSchema=[
 'CREATE TABLE IF NOT EXISTS deletion_actor(actor INTEGER PRIMARY KEY,kind TEXT NOT NULL)',
 'CREATE TABLE IF NOT EXISTS deletion_intent(eid INTEGER PRIMARY KEY,lid INTEGER UNIQUE,uid INTEGER,peer INTEGER,lv INTEGER,at INTEGER)',
 'CREATE TABLE IF NOT EXISTS deletion_log(id INTEGER PRIMARY KEY,actor INTEGER,kind TEXT,at INTEGER,original TEXT)',
 ...['entries','lentries'].map(table=>{
  const fields=binFields[table].split(',').map(k=>"'"+k+"',OLD."+k).join(',');
  return `CREATE TRIGGER IF NOT EXISTS audit_removed_${table} BEFORE DELETE ON ${table}
    BEGIN
     INSERT INTO deletion_log(actor,kind,at,original)
      SELECT actor,kind||':${table}',unixepoch()*1000,json_object(${fields}) FROM deletion_actor;
    END`;
 }),
 `CREATE TRIGGER IF NOT EXISTS audit_classification BEFORE UPDATE OF expense ON lentries
  WHEN OLD.expense IS NOT NULL AND NEW.expense IS NULL BEGIN
  INSERT INTO deletion_log(actor,kind,at,original) SELECT actor,'unclassify',unixepoch()*1000,
   json_object(${binFields.lentries.split(',').map(k=>"'"+k+"',OLD."+k).join(',')}) FROM deletion_actor;
 END`,
 `CREATE TRIGGER IF NOT EXISTS cancel_master AFTER UPDATE OF del ON entries WHEN NEW.del IS NULL
  BEGIN DELETE FROM deletion_intent WHERE eid=OLD.id; END`,
 `CREATE TRIGGER IF NOT EXISTS detach_master AFTER DELETE ON entries BEGIN
   SELECT CASE WHEN EXISTS(SELECT 1 FROM deletion_intent WHERE eid=OLD.id)
    AND NOT EXISTS(SELECT 1 FROM deletion_intent i JOIN deletion_actor a
     JOIN users u ON u.id=i.uid JOIN lentries l ON l.id=i.lid AND l.uid=i.uid AND l.eid=i.eid
     WHERE i.eid=OLD.id AND u.lv=i.lv AND l.transfer_id IS NULL AND l.own=0
      AND ((a.kind='ledger' AND i.peer IS NULL AND a.actor=i.uid)
       OR (a.kind='approval' AND a.actor=i.peer AND u.ph=OLD.del)))
    THEN RAISE(ABORT,'stale ledger request') END;
   INSERT INTO deletion_log(actor,kind,at,original)
    SELECT uid,'ledger-request',at,json_object('eid',eid,'id',lid,'approver',peer)
    FROM deletion_intent WHERE eid=OLD.id AND peer IS NOT NULL;
   DELETE FROM lentries WHERE id=(SELECT lid FROM deletion_intent WHERE eid=OLD.id) AND eid=OLD.id;
   DELETE FROM deletion_intent WHERE eid=OLD.id;
   INSERT INTO deletion_log(actor,kind,at,original)
    SELECT actor,'detach',unixepoch()*1000,json_object('uid',uid,'id',id,'eid',eid)
    FROM deletion_actor CROSS JOIN lentries WHERE eid=OLD.id;
   UPDATE lentries SET eid=NULL WHERE eid=OLD.id;
   DELETE FROM dues WHERE eid=OLD.id;
   DELETE FROM dstage WHERE eid=OLD.id;
   DELETE FROM cutx WHERE eid=OLD.id;
 END`
];
async function financialBatch(q,uid,kind,statements){
 const results=await q.batch([
  q.prepare('INSERT INTO deletion_actor(actor,kind) VALUES(?,?)').bind(uid,kind),
  ...statements,q.prepare('DELETE FROM deletion_actor WHERE actor=?').bind(uid)
 ]);
 return results.slice(1,-1);
}
async function removeMaster(env,q,u,b){
 const expected=b.expectedLv??null,id=b.id;
 const stale=()=>er('Details changed. Refresh and review before deleting.',409);
 if(!Number.isSafeInteger(id)||id<=0||expected!==null&&(!Number.isSafeInteger(expected)||expected<0))return stale();
 const l=await q.prepare('SELECT * FROM lentries WHERE id=? AND uid=?').bind(id,u.id).first();
 if(!l||l.transfer_id!==(b.transfer_id||null))return stale();
 if(b.eid!=null&&(l.own||l.eid!==b.eid))return stale();
 if(l.eid!=null&&!l.own){
  // Older clients preview only a personal deletion. Require a fresh linked review.
  if(expected===null||b.eid!==l.eid||b.expectedRev!==u.rev||l.transfer_id)return stale();
  const [entry,gone]=await q.batch([q.prepare(EQ).bind(l.eid,u.ph,u.id),q.prepare(PGQ).bind(l.eid,u.ph)]);
  const e=entry.results[0],direct=!!gone.results[0]?.g;
  if(!e||e._bk||e.del||e.ereq||e.st!=='a'||(!direct&&!e._oid)||b.approval!==!direct)return stale();
  const guard=q.prepare(`INSERT INTO deletion_intent(eid,lid,uid,peer,lv,at)
   SELECT e.id,l.id,u.id,?1,u.lv,?2 FROM entries e JOIN lentries l ON l.eid=e.id JOIN users u ON u.id=l.uid
   WHERE l.id=?3 AND l.uid=?4 AND l.own=0 AND e.id=?5 AND e.st='a' AND e.del IS NULL AND e.ereq IS NULL
    AND u.lv=?6 AND u.rev=?7 AND NOT EXISTS(SELECT 1 FROM meta WHERE k='move:'||e.id)
    AND NOT EXISTS(SELECT 1 FROM deletion_intent WHERE eid=e.id)
    AND (${PGQ.replaceAll('?1','?5').replaceAll('?2','?8')})=?9
    AND NOT EXISTS(SELECT 1 FROM blocks WHERE (uid=u.id AND ph=?10) OR (uid=?1 AND ph=u.ph))
    AND (?1 IS NULL OR EXISTS(SELECT 1 FROM users WHERE id=?1 AND ph=?10))
   RETURNING eid`).bind(direct?null:e._oid,Date.now(),id,u.id,e.id,expected,u.rev,u.ph,+direct,e.a===u.ph?e.b:e.a);
  const change=direct?'DELETE FROM entries':'UPDATE entries SET del=?2';
  const args=direct?[e.id]:[e.id,u.ph];
  const [claim,,users]=await financialBatch(q,u.id,'ledger',[guard,
   q.prepare(change+' WHERE id=?1 AND changes()=1').bind(...args),revQ(q,e.a,e.b)]);
  if(!claim.results.length)return stale();
  await pingRows(env,users.results);
  return J({ok:1,pending:!direct});
 }
 const del=l.transfer_id
  ?q.prepare(`DELETE FROM lentries WHERE uid=?1 AND transfer_id=?2 AND transfer_id=(SELECT transfer_id FROM lentries WHERE id=?3 AND uid=?1)
    AND (?4 IS NULL OR ?4=(SELECT lv FROM users WHERE id=?1))
    AND (SELECT count(*) FROM lentries WHERE uid=?1 AND transfer_id=?2 AND eid IS NULL)=2`).bind(u.id,l.transfer_id,id,expected)
  :q.prepare(`DELETE FROM lentries WHERE id=?1 AND uid=?2 AND transfer_id IS NULL AND COALESCE(cat,'')<>'Transfer'
   AND (eid IS NULL OR own=1) AND (?3 IS NULL OR ?3=(SELECT lv FROM users WHERE id=?2))
   AND NOT EXISTS(SELECT 1 FROM deletion_intent WHERE lid=?1)`).bind(id,u.id,expected);
 const [result]=await financialBatch(q,u.id,'ledger',[del]);
 if(!result.meta.changes)return er('Entry changed. Refresh and try again.');
 await bump(env,'id=?',u.id);return J({ok:1});
}

const binAggregate=(table,filter)=>{
 const pairs=binFields[table].split(',').map(c=>"'"+c+"',"+c).join(',');
 return "json((SELECT json_group_array(json_object("+pairs+")) FROM "+table+" WHERE "+filter+"))";
};
const binOwners=(x,y)=>`(SELECT json_group_array(json_object('id',id,'ph',ph,'cut',cut))
 FROM (SELECT u.id,u.ph,c.cut FROM users u LEFT JOIN cuts c ON c.uid=u.id
 AND c.ph=CASE WHEN u.ph=${x} THEN ${y} ELSE ${x} END WHERE u.ph IN (${x},${y}) ORDER BY u.id))`;
// One D1 batch takes the snapshot and deletes that exact set. No intermediate
// network roundtrip. A rollback, stale approval or empty selection deletes nothing.
async function khPurge(q,u,y,k,{cut=null,request=null}={}){
 const x=u.ph,token=crypto.randomUUID(),limited=cut!==null;
 const eligible=limited?`EXISTS(SELECT 1 FROM cuts c JOIN users o ON c.uid=o.id
   WHERE o.ph=?2 AND c.ph=?1 AND c.cut=?7 AND NOT EXISTS(SELECT 1 FROM parties WHERE uid=o.id AND ph=?1))`
 :request?`EXISTS(SELECT 1 FROM khdel WHERE id=?7 AND a=?2 AND b=?1 AND k=?3)
   AND NOT EXISTS(SELECT 1 FROM blocks WHERE (uid=?6 AND ph=?2) OR (uid=(SELECT id FROM users WHERE ph=?2) AND ph=?1))`
 :`NOT EXISTS(SELECT 1 FROM users WHERE ph=?2)`;
 const where=KPR+' AND '+KNM+'=?3'+(limited?' AND id<=?7':'');
 const saved=Object.keys(binFields).map(t=>t==='lentries'?"'lentries',json('[]')":"'"+t+"',"+binAggregate(t,
   (t==='entries'?'id':'eid')+' IN (SELECT id FROM picked)'+(t==='lentries'?' AND own=0':'')));
 const args=[x,y,k,Date.now(),token,u.id];if(limited||request)args.push(limited?cut:request);
 const save=q.prepare(`WITH picked AS MATERIALIZED (SELECT id FROM entries WHERE ${where})
  INSERT INTO khbin(a,b,k,at,n,ent)
  SELECT ?1,?2,?3,?4,count(*),json_object('v',3,'token',?5,'owners',json(${binOwners('?1','?2')}),${saved.join(',')})
  FROM picked HAVING count(*)>0 AND EXISTS(SELECT 1 FROM users WHERE ph=?1 AND id=?6) AND ${eligible}
   AND NOT EXISTS(SELECT 1 FROM picked JOIN meta ON k='move:'||picked.id)
  RETURNING id`).bind(...args);
 // The random token prevents an ignored insert from reusing a previous batch's archive.
 const latest="SELECT ent FROM khbin WHERE id=(SELECT MAX(id) FROM khbin) AND json_extract(ent,'$.token')=?1";
 const ids="SELECT json_extract(value,'$.id') FROM json_each(("+latest+"),'$.entries')";
 const statements=[save];
 for(const table of ['cutx','dues','dstage','entries']){
  statements.push(q.prepare('DELETE FROM '+table+' WHERE '+(table==='lentries'?'own=0 AND ':'')+
    (table==='entries'?'id':'eid')+' IN ('+ids+')').bind(token));
 }
 if(!limited)statements.push(q.prepare(`DELETE FROM khren WHERE ((a=?2 AND b=?3) OR (a=?3 AND b=?2))
   AND f=?4 AND EXISTS(${latest})`).bind(token,x,y,k));
 if(request)statements.push(q.prepare(`DELETE FROM khdel WHERE id=?2 AND EXISTS(${latest})`).bind(token,request));
 statements.push(q.prepare(`UPDATE users SET rev=rev+1 WHERE ph IN (?2,?3) AND EXISTS(${latest}) RETURNING id,rev`).bind(token,x,y));
 try{
  const result=await financialBatch(q,u.id,'archive',statements);
  return result[0].results.length?result.at(-1).results:er('Khata or approval changed. Refresh and check both records.',409);
 }catch(e){return er('Could not safely archive the khata. Deletion cancelled. Refresh before retrying.',409)}
}

async function binRestore(env,q,id){
 if(!Number.isSafeInteger(id)||id<=0)return er('Choose a valid archive.');
 const r=await q.prepare('SELECT * FROM khbin WHERE id=?').bind(id).first();
 if(!r)return er('Archive not found.',404);
 const key='khrestored:'+id,receipt=()=>q.prepare('SELECT 1 FROM meta WHERE k=?').bind(key).first();
 const replay=()=>J({ok:1,n:r.n,replayed:1});
 if(await receipt())return replay();
 if(Date.now()-r.at>KBIN)return er('This archive is outside the 15-day restoration window.');
 let data;
 try{data=JSON.parse(r.ent)}catch(e){}
 const legacy=Array.isArray(data);
 const invalid=()=>er('The archive is incomplete or inconsistent. It has been preserved for review.',409);
 if(legacy)data={entries:data};
 else if(!data||![2,3].includes(data.v)||!Array.isArray(data.owners))return invalid();
 const tables=legacy?['entries']:Object.keys(binFields);
 if(tables.some(t=>!Array.isArray(data[t]))||!r.n||data.entries.length!==r.n)return invalid();
 const ids=new Set();
 for(const e of data.entries){
  if(!e||!Number.isSafeInteger(e.id)||e.id<=0||ids.has(e.id)||(e.kh||'Personal')!==r.k||
    !((e.a===r.a&&e.b===r.b)||(e.a===r.b&&e.b===r.a)))return invalid();
  ids.add(e.id);
 }
 if(!legacy){
  for(const table of tables.slice(1))for(const row of data[table]){
   if(!row||!ids.has(row.eid)||('uid' in row&&!data.owners.some(o=>o.id===row.uid)))return invalid();
   // Old v2 payloads omit expense. SQLite json_extract then restores NULL.
   if(table==='lentries'&&data.v===3&&!Object.hasOwn(row,'expense'))return invalid();
   if(table==='lentries'&&row.expense!=null&&(typeof row.expense!=='string'||!row.expense.trim()||row.expense.length>32))return invalid();
   if(table==='lentries'&&(row.own!==0||row.transfer_id!=null))return invalid();
  }
 }
 const token=crypto.randomUUID(),today=new Date(Date.now()+19800000).toISOString().slice(0,10);
 // Guard every insert with the same receipt. A competing retry must never
 // reassign an entry ID or attach a ledger row to a new owner or account.
 const owners=legacy?`NOT EXISTS(SELECT 1 FROM users WHERE ph IN (h.a,h.b) AND created>h.at)`
 :`json_extract(h.ent,'$.owners')=${binOwners('h.a','h.b')}
   AND NOT EXISTS(SELECT 1 FROM json_each(h.ent,'$.lentries') j
    WHERE json_extract(j.value,'$.acc')<>0 AND NOT EXISTS(
     SELECT 1 FROM laccts WHERE id=json_extract(j.value,'$.acc') AND uid=json_extract(j.value,'$.uid')))`;
 const claim=q.prepare(`INSERT INTO meta(k,v) SELECT ?,? FROM khbin h
  WHERE h.id=? AND h.ent=? AND h.at>=? AND ${owners}
  ON CONFLICT(k) DO NOTHING RETURNING k`).bind(key,token,id,r.ent,Date.now()-KBIN);
 const won='EXISTS(SELECT 1 FROM meta WHERE k=?1 AND v=?2)';
 const archive='(SELECT ent FROM khbin WHERE id=?3)';
 const entries=`json_each(${archive},'${legacy?'$':'$.entries'}')`;
 const statements=[claim,q.prepare("INSERT OR IGNORE INTO meta(k,v) VALUES('restore:silent','1')")];
 for(const table of tables){
  const columns=binFields[table],values=columns.split(',').map(c=>"json_extract(value,'$."+c+"')");
  statements.push(q.prepare(`INSERT INTO ${table}(${columns}) SELECT ${values.join(',')}
   FROM json_each(${archive},'${legacy?'$':'$.'+table}') WHERE ${won}`).bind(key,token,id));
 }
 // Do not alert users again about debts already overdue at restore time.
 for(const [name,fields] of [['dues',''],['dstage',",json_extract(value,'$.due'),'od'"]]){
  statements.push(q.prepare(`INSERT OR IGNORE INTO ${name}(${binFields[name]})
   SELECT json_extract(value,'$.id')${fields} FROM ${entries}
   WHERE ${won} AND json_extract(value,'$.due')<?4`).bind(key,token,id,today));
 }
 statements.push(q.prepare("DELETE FROM meta WHERE k='restore:silent'"));
 statements.push(q.prepare(`UPDATE users SET rev=rev+1 WHERE ${won} AND ph IN (?3,?4) RETURNING id,rev`).bind(key,token,r.a,r.b));
 let res;
 try{res=await q.batch(statements)}catch(e){return er('Restore cancelled. Check for conflicting records. The archive is preserved.',409)}
 if(!res[0].results.length)return await receipt()?replay():er('The owner, account or archive changed. Review before restoring.',409);
 await pingRows(env,res.at(-1).results);
 await lg(q,'admin','khata_restore',r.a,r.b+' · '+r.k);
 const pa=await q.prepare('SELECT 1 FROM parties WHERE (uid=(SELECT id FROM users WHERE ph=?1) AND ph=?2) OR (uid=(SELECT id FROM users WHERE ph=?2) AND ph=?1)').bind(r.a,r.b).first();
 return J({ok:1,n:r.n,orphan:pa?0:1,legacy:legacy?1:0});
}
// erase EVERYTHING between two numbers for good (used once both sides have deleted the party)
// Claim exactly the reviewed pair inside the transaction. All cleanup,
 // including the party and cuts, rolls back on a failed linked-row delete.
async function pairPurge(q,u,ph,party,last){
 const key='purge:'+crypto.randomUUID(),guard='EXISTS(SELECT 1 FROM meta WHERE k=?3)';
 const pair='SELECT id FROM entries WHERE '+KPR;
 const claim=q.prepare(`INSERT INTO meta(k,v) SELECT ?3,'1'
 WHERE EXISTS(SELECT 1 FROM parties WHERE uid=?4 AND id=?5 AND ph=?2)
 AND EXISTS(SELECT 1 FROM users WHERE id=?4 AND rev=?7 AND lv=?8)
 AND COALESCE((SELECT MAX(id) FROM entries WHERE ${KPR}),0)=?6
 AND NOT EXISTS(SELECT 1 FROM users o WHERE o.ph=?2 AND
  (EXISTS(SELECT 1 FROM parties WHERE uid=o.id AND ph=?1) OR
   NOT EXISTS(SELECT 1 FROM cuts WHERE uid=o.id AND ph=?1 AND cut>=?6)))
 RETURNING k`).bind(u.ph,ph,key,u.id,party,last,u.rev,u.lv);
 const run=sql=>q.prepare(sql+' AND '+guard).bind(u.ph,ph,key);
 const batch=await financialBatch(q,u.id,'party',[claim,
  ...['dues','dstage','cutx'].map(t=>run('DELETE FROM '+t+' WHERE '+(t==='lentries'?'own=0 AND ':'')+'eid IN ('+pair+')')),
  ...['entries','khren','khdel','oldreq'].map(t=>run('DELETE FROM '+t+' WHERE '+KPR)),
  run('DELETE FROM cuts WHERE ((ph=?1 AND uid IN (SELECT id FROM users WHERE ph=?2)) OR (ph=?2 AND uid IN (SELECT id FROM users WHERE ph=?1)))'),
  q.prepare('DELETE FROM parties WHERE uid=? AND id=? AND EXISTS(SELECT 1 FROM meta WHERE k=?)').bind(u.id,party,key),
  q.prepare('DELETE FROM meta WHERE k=?').bind(key),
  revQ(q,u.ph,ph)]);
 return batch[0].results.length?batch.at(-1).results:null;
}
// true when the other side can never see entry `id` (not on Bright Khata, or they deleted the party after it): nothing to ask them, so deletes are direct
const peerGone=async(q,ph,me,id)=>{const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(ph).first();if(!o)return true;
 const c=await q.prepare('SELECT cut FROM cuts WHERE uid=? AND ph=?').bind(o.id,me).first();if(!c||c.cut<id)return false;return !await q.prepare('SELECT 1 FROM cutx WHERE uid=? AND eid=?').bind(o.id,id).first()};
// entries that the SHARER (?3 = uid, ?2 = phone) can see and the RECEIVER (?4 = uid, ?1 = phone) cannot: this is exactly what "Share khata" gives
const SHQ="FROM entries e WHERE ((e.a=?1 AND e.b=?2) OR (e.a=?2 AND e.b=?1)) AND e.st='a' AND (e.id>COALESCE((SELECT cut FROM cuts WHERE uid=?3 AND ph=?1),0) OR e.id IN (SELECT eid FROM cutx WHERE uid=?3)) AND e.id<=COALESCE((SELECT cut FROM cuts WHERE uid=?4 AND ph=?2),0) AND e.id NOT IN (SELECT eid FROM cutx WHERE uid=?4)";
const UPI=/^[\w.\-]{2,64}@[a-z][a-z0-9]{1,31}$/;

// ---- 2FA with Google Authenticator (TOTP, RFC 6238: SHA-1, 6 digits, 30 seconds) ----
// Optional secret TFA_KEY (any long random text): when set, 2FA secrets are encrypted in the database. Set it once and never change it.
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32e=u=>{let o='',v=0,n=0;for(const c of u){v=(v<<8)|c;n+=8;while(n>=5){o+=B32[(v>>>(n-5))&31];n-=5}}if(n)o+=B32[(v<<(5-n))&31];return o};
const b32d=s=>{let v=0,n=0;const o=[];for(const ch of String(s).replace(/=+$/,'').toUpperCase()){const i=B32.indexOf(ch);if(i<0)continue;v=(v<<5)|i;n+=5;if(n>=8){o.push((v>>>(n-8))&255);n-=8}}return new Uint8Array(o)};
async function hotp(key,ctr){const k=await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-1'},false,['sign']),m=new Uint8Array(8);let c=ctr;for(let i=7;i>=0;i--){m[i]=c&255;c=Math.floor(c/256)}
 const h=new Uint8Array(await crypto.subtle.sign('HMAC',k,m)),o=h[19]&15,n=(((h[o]&127)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3])%1e6;return String(n).padStart(6,'0')}
// returns the matching 30-second step (accepts one step early or late for clock drift) or 0. A step <= `last` was already used.
async function totpStep(key,code,last){try{const now=Math.floor(Date.now()/3e4);for(const d of [0,-1,1]){const st=now+d;if(st<=last)continue;if(safeEq(await hotp(key,st),String(code)))return st}}catch(e){}return 0}
const tfKey=async env=>env.TFA_KEY?crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',new TextEncoder().encode(env.TFA_KEY)),'AES-GCM',false,['encrypt','decrypt']):null;
const tfSeal=async(env,sec)=>{const k=await tfKey(env);if(!k)return 'p:'+sec;const iv=crypto.getRandomValues(new Uint8Array(12));return 'e:'+b64u(iv)+'.'+b64u(await crypto.subtle.encrypt({name:'AES-GCM',iv},k,new TextEncoder().encode(sec)))};
const tfOpen=async(env,v)=>{v=String(v||'');if(v.startsWith('p:'))return v.slice(2);if(!v.startsWith('e:'))return '';const k=await tfKey(env);if(!k)return '';try{const[i,c]=v.slice(2).split('.');return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64u(i)},k,unb64u(c)))}catch(e){return ''}};
// Recovery requests authorize review only. Bind to the exact account and factor at request time.
// Legacy requests have no binding and must be resubmitted before approval.
const tfBinding=async x=>'v1.'+await th(JSON.stringify([x.id,x.ph,x.gsub,x.grm,x.tfs,x.pw]));
const tfReq=async(q,x)=>{const now=Date.now(),tp=await tfBinding(x);
 const r=await q.prepare('INSERT INTO tfreq(ph,name,at,tp) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM tfreq WHERE ph=? AND tp=? AND done=0 AND at>?)').bind(x.ph,x.name,now,tp,x.ph,tp,now-TMPMS).run();
 if(r.meta.changes)await lg(q,'user','tfa_request',x.ph);
 return {ok:1}};
const tfPending=async q=>(await q.prepare("SELECT id,ph phone,name,at,at+? exp,tp LIKE 'v1.%' verified FROM tfreq WHERE done=0 AND at>? ORDER BY at DESC LIMIT 100").bind(TMPMS,Date.now()-TMPMS).all()).results;
const adminStep=async(q,env,code)=>{const cd=String(code||'').trim();
 if(!env.ADMIN_TOTP||!/^\d{6}$/.test(cd))return false;
 const step=await totpStep(b32d(env.ADMIN_TOTP),cd,0);if(!step)return false;
 const r=await q.prepare("INSERT INTO meta(k,v) VALUES('admtfl',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v WHERE CAST(meta.v AS INTEGER)<CAST(excluded.v AS INTEGER)").bind(String(step)).run();
 return !!r.meta.changes};

// ---- Sign in with Google: checks the ID token (RS256 signature, issuer, audience, expiry, verified email) ----
const GCID='915437309891-eo3lcevfvlps4iu8v7tekvtrm25h0okp.apps.googleusercontent.com';   // public web client id; env.GOOGLE_CLIENT_ID overrides it
let GKEYS=null,GKT=0;
const gKey=async kid=>{const now=Date.now();if(!GKEYS||now-GKT>36e5||(!GKEYS.some(k=>k.kid===kid)&&now-GKT>6e4)){try{const r=await fetch('https://www.googleapis.com/oauth2/v3/certs');if(r.ok){GKEYS=(await r.json()).keys||[];GKT=now}}catch(e){}}return(GKEYS||[]).find(k=>k.kid===kid)||null};
const gVerify=async(env,cred)=>{try{const t=String(cred||'').split('.');if(t.length!==3)return null;const td=new TextDecoder(),h=JSON.parse(td.decode(unb64u(t[0]))),c=JSON.parse(td.decode(unb64u(t[1])));if(h.alg!=='RS256')return null;
 const jwk=await gKey(h.kid);if(!jwk)return null;const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
 if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,unb64u(t[2]),new TextEncoder().encode(t[0]+'.'+t[1])))return null;
 if(c.iss!=='https://accounts.google.com'&&c.iss!=='accounts.google.com')return null;if(c.aud!==(env.GOOGLE_CLIENT_ID||GCID))return null;if(!c.exp||c.exp*1e3<Date.now())return null;
 if(!c.sub||(c.email_verified!==true&&c.email_verified!=='true'))return null;
 return{sub:String(c.sub),email:String(c.email||'').slice(0,120),name:String(c.name||'').trim().slice(0,40)}}catch(e){return null}};

// Proof that the signed-in person owns the account before a sensitive action: the password, or for a Google-only account a fresh Google sign in of the linked Google account
const GFAIL='Google check failed. Choose your own Google account again.';
const proof=async(env,u,b,k)=>{if(u.gonly){const g=await gVerify(env,b[k||'cred']);return!!g&&!!u.gsub&&g.sub===u.gsub}return safeEq(u.pw,await hash(String(b.password||''),u.salt))};

// 2FA check shared by the Google sign-in path: no code yet -> {need:1}; wrong -> {err:Response}; right -> {ok:1} (a code works once)
const tfaGate=async(env,q,u,b)=>{const raw0=String(b.code||'').trim();if(!raw0)return{need:1};const cd=raw0.replace(/\D/g,'');if(cd.length!==6)return{err:er('Enter the 6-digit code from Google Authenticator.')};
 const tk='tfa:'+u.ph;if(!await rlOk(q,tk,5,WIN15))return{err:er('Too many wrong codes. Try again after 15 minutes.',429)};
 const st=await totpStep(b32d(await tfOpen(env,u.tfs)),cd,u.tfl);if(!st){await rlFail(q,tk,WIN15);await lg(q,'user','tfa_fail',u.ph);return{err:er('Wrong code. Open Google Authenticator and type the current 6-digit code.',401)}}
 const r=await q.prepare('UPDATE users SET tfl=? WHERE id=? AND tfon=1 AND tfl<? AND tfs=? AND dis=0').bind(st,u.id,st,u.tfs).run();
 return r.meta.changes?{ok:1}:{err:er('Account or code changed. Sign in again.',409)}};

// at most once in 10 minutes per user per server instance; the new notice pings the app by itself
const DUEAT=new Map();
const dueBg=(env,q,u)=>{const n=Date.now();if(n-(DUEAT.get(u.id)||0)<6e5)return;if(DUEAT.size>5e3)DUEAT.clear();DUEAT.set(u.id,n);
 return bg((async()=>{try{await dueCheck(env,q,u.ph)}catch(e){}try{await acctDueCheck(env,q,u.id)}catch(e){}try{await ledgerDueCheck(env,q,u.id)}catch(e){}})())};
   // request context: lets slow background work finish after the reply is sent
// flood guard: counts every request per IP in memory (free, touches no database). Generous on purpose: many phones on one mobile network share a single IP.
const FL=new Map(),FLMAX=300,FLWIN=6e4;
const flood=ip=>{const now=Date.now();let f=FL.get(ip);if(!f||now-f[1]>FLWIN){if(FL.size>5e3)FL.clear();f=[0,now];FL.set(ip,f)}return ++f[0]>FLMAX};
function calendarDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value)||value.startsWith('0000'))return false;
 const date=new Date(value+'T00:00:00Z');
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}

// Only the source party sees a deletion request. Destination identifiers stay
// private until approval. Both posting legs change in one D1 transaction.
const moveConflict=()=>er('Move changed or unavailable. Refresh and check both parties.',409);
// Only resolve previously stored, consent-bound intents. No new Move requests.
async function moveBatch(q,statements){
 try{return await q.batch(statements)}
 catch(err){
  if(/constraint failed: (receipts|meta|entries\.a)/i.test(String(err)))return null;
  throw err
 }
}
async function finishMove(env,q,e,m,pending,actor){
 if(!pending)return moveConflict();
 const id=e.id,key='move:'+id;
 const dst=await q.prepare('SELECT ph FROM parties WHERE uid=? AND id=?').bind(m.uid,m.target).first();
 if(!dst||[e.a,e.b].includes(dst.ph))return moveConflict();
 const dir=e.a===actor?e.dir:e.dir==='g'?'r':'g';
 const source=actor===e.a?e.b:e.a;
 const guard="EXISTS(SELECT 1 FROM meta WHERE k='move:'||CAST(?1 AS INTEGER) AND v=?3)";
 const claim=q.prepare(`INSERT INTO receipts(uid,op,digest)
  VALUES(?4,?5,CASE WHEN ${guard} AND EXISTS(
  SELECT 1 FROM users a JOIN parties t ON t.uid=a.id
  WHERE a.id=?4 AND a.ph=?2 AND t.id=?6 AND t.ph=?7
   AND NOT EXISTS(SELECT 1 FROM blocks WHERE (uid=?4 AND ph IN (?7,?8))
    OR (ph=?2 AND uid IN (SELECT id FROM users WHERE ph IN (?7,?8))))
  ) THEN ?9 END)`).bind(id,actor,pending,m.uid,'moved:'+id,m.target,dst.ph,source,m.op);
 const insert=q.prepare(`INSERT INTO entries(a,b,amt,dir,note,d,st,kh,due)
  VALUES(CASE WHEN EXISTS(SELECT 1 FROM entries WHERE id=? AND a=? AND b=? AND st=?
    AND del IS ? AND ereq IS NULL AND amt=? AND d=? AND note IS ? AND due IS ? AND kh IS ?)
    THEN ? END,?,?,?,?,?,'a',?,?)`).bind(id,e.a,e.b,e.st,e.del,e.amt,e.d,e.note,e.due,e.kh,actor,dst.ph,e.amt,dir,e.note,e.d,e.kh,e.due);
 const statements=[claim,insert,
  q.prepare('UPDATE lentries SET eid=(SELECT max(id) FROM entries) WHERE uid=? AND eid=?').bind(m.uid,id),
  q.prepare(`INSERT INTO lentries(uid,dir,amt,cat,note,d,acc,eid,pend)
   SELECT u.id,?,?,'',?,?,COALESCE(a.id,0),(SELECT max(id) FROM entries),a.id IS NULL
   FROM users u LEFT JOIN laccts a ON a.id=(SELECT id FROM laccts WHERE uid=u.id AND isdef=1 LIMIT 1)
   WHERE u.ph=?`).bind(dir==='g'?'i':'o',e.amt,e.note,e.d,dst.ph),
  q.prepare('DELETE FROM lentries WHERE eid=? AND own=0').bind(id),
  ...['cutx','dues','dstage'].map(t=>q.prepare('DELETE FROM '+t+' WHERE eid=?').bind(id)),
  q.prepare('DELETE FROM entries WHERE id=?').bind(id),
  q.prepare('DELETE FROM meta WHERE k=?').bind(key),
  q.prepare('UPDATE users SET rev=rev+1 WHERE ph IN (?,?,?) RETURNING id,rev').bind(e.a,e.b,dst.ph)];
 const result=await moveBatch(q,statements);
 if(!result)return moveConflict();
 await pingRows(env,result.at(-1).results);
 return J({ok:1});
}

// The receipt and financial rows commit or roll back together. Keep the receipt
// after deletion so a delayed retry cannot recreate a deleted transaction.
async function createOnce(q,uid,op,digest,statements){
 if(!op)return q.batch(statements);
 const receipt=q.prepare('INSERT INTO receipts(uid,op,digest) VALUES(?,?,?)').bind(uid,op,digest);
 try{return (await q.batch([receipt,...statements])).slice(1)}
 catch(error){
  const saved=await q.prepare('SELECT digest FROM receipts WHERE uid=? AND op=?').bind(uid,op).first();
  if(!saved)throw error;
  return saved.digest===digest?J({ok:1,replayed:true}):er('Save identifier already used for different data.',409);
 }
}
async function createLedger(env,uid,op,digest,rows){
 const q=env.DB;
 const revision=q.prepare('UPDATE users SET rev=rev+1 WHERE id=? RETURNING id,rev').bind(uid);
 const result=await createOnce(q,uid,op,digest,[...rows,revision]);
 if(result instanceof Response)return result;
 await pingRows(env,result.at(-1).results);
 return J({ok:1});
}
// The separate migration may finish while this Worker is serving requests.
// Cache only confirmed availability. Never retain a pending request across events.
let readsAvailable=false;
async function hasPartyReads(q){
 if(readsAvailable)return true;
 const table=await q.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='party_reads'").first();
 if(table)readsAvailable=true;
 return readsAvailable;
}
const readOwner=u=>th('party-reads:'+u.id+':'+u.created+':'+u.ph);
// Cursor is exclusive. Guard both order and membership by the snapshot version.
const pageFields='id,dir,amt,cat,note,d,acc,due,eid,pend,transfer_id,expense,own';
function ledgerPage(q,uid,after,classified){
 const where=classified?" AND pend=0 AND expense IS NOT NULL AND expense<>''":"";
 const seek=after?' AND (d,id)<(?,?)':'';
 return q.prepare('SELECT '+pageFields+' FROM lentries WHERE uid=?'+where+seek+' ORDER BY d DESC,id DESC LIMIT 50')
  .bind(uid,...(after?[after.d,after.id]:[]));
}
const ledgerTotalsSql=`SELECT acc,COUNT(*) size,
  SUM(pend=0) n,
  SUM(CASE WHEN pend=0 AND dir='i' THEN amt ELSE 0 END) i,
  SUM(CASE WHEN pend=0 AND dir='o' THEN amt ELSE 0 END) o,
  SUM(CASE WHEN pend=0 AND expense<>'' THEN 1 ELSE 0 END) tags,
  SUM(CASE WHEN pend=0 AND expense<>'' AND dir='i' THEN amt ELSE 0 END) income,
  SUM(CASE WHEN pend=0 AND expense<>'' AND dir='o' THEN amt ELSE 0 END) spent,
  MAX(CASE WHEN pend=0 THEN d||'|'||printf('%010d',id) END) last
  FROM lentries WHERE uid=?1 GROUP BY acc`;
// Optional per-owner materialization. Absent owners continue using the exact
// indexed posting guard. First paged read seeds the cache in one SQLite batch.
// Zero-size records retain the initialization marker, never a posting.
const rollupColumns=['size','n','i','o','tags','income','spent'];
function rollupSchema(){
 const stamp=r=>r+".d||'|'||printf('%010d',"+r+".id)";
 const amounts=r=>{
  const posted=r+'.pend=0',tag=posted+" AND COALESCE("+r+".expense,'')<>''";
  const amount=(predicate,dir)=>"CASE WHEN "+predicate+" AND "+r+".dir='"+dir+"' THEN "+r+".amt ELSE 0 END";
  return ['1','('+posted+')',amount(posted,'i'),amount(posted,'o'),'('+tag+')',amount(tag,'i'),amount(tag,'o')];
 };
 const plus=`INSERT INTO ledger_rollup VALUES(NEW.uid,NEW.acc,${amounts('NEW')},CASE WHEN NEW.pend=0 THEN ${stamp('NEW')} END)
 ON CONFLICT(uid,acc) DO UPDATE SET ${rollupColumns.map(k=>k+'='+k+'+excluded.'+k)},
 last=CASE WHEN excluded.last>COALESCE(last,'') THEN excluded.last ELSE last END;`;
 const minus=`UPDATE ledger_rollup SET ${amounts('OLD').map((x,i)=>rollupColumns[i]+'='+rollupColumns[i]+'-'+x)},
 last=CASE WHEN OLD.pend=0 AND last=${stamp('OLD')} THEN
 (SELECT d||'|'||printf('%010d',id) FROM lentries WHERE uid=OLD.uid AND acc=OLD.acc AND pend=0 ORDER BY d DESC,id DESC LIMIT 1)
 ELSE last END WHERE uid=OLD.uid AND acc=OLD.acc;`;
 const trigger=(name,action,r,sql)=>`CREATE TRIGGER IF NOT EXISTS roll_${name} AFTER ${action} ON lentries
 WHEN EXISTS(SELECT 1 FROM ledger_rollup WHERE uid=${r}.uid AND acc=0) BEGIN ${sql} END`;
 const changes='UPDATE OF uid,acc,pend,dir,amt,expense,d,id';
 return [
  `CREATE TABLE IF NOT EXISTS ledger_rollup(uid INTEGER,acc INTEGER,${rollupColumns.map(k=>k+' INTEGER NOT NULL CHECK('+k+'>=0)')},last TEXT,PRIMARY KEY(uid,acc)) WITHOUT ROWID`,
  trigger('ins','INSERT','NEW',plus),trigger('del','DELETE','OLD',minus),
  trigger('sub',changes,'OLD',minus),trigger('add',changes,'NEW',plus),
  'CREATE TRIGGER IF NOT EXISTS roll_clean AFTER DELETE ON users BEGIN DELETE FROM ledger_rollup WHERE uid=OLD.id; END',
  "INSERT OR IGNORE INTO meta(k,v) VALUES('roll1','1')"
 ];
}
async function ensureRollup(q,uid){
 if(await q.prepare('SELECT 1 FROM ledger_rollup WHERE uid=? AND acc=0').bind(uid).first())return;
 await q.batch([
  q.prepare('INSERT INTO ledger_rollup SELECT ?1,* FROM ('+ledgerTotalsSql+') WHERE NOT EXISTS(SELECT 1 FROM ledger_rollup WHERE uid=?1 AND acc=0)').bind(uid),
  q.prepare('INSERT OR IGNORE INTO ledger_rollup VALUES(?,0,0,0,0,0,0,0,0,NULL)').bind(uid)
 ]);
}
function postingRoom(limit){
 return `CASE WHEN EXISTS(SELECT 1 FROM ledger_rollup WHERE uid=?1 AND acc=0)
 THEN (SELECT SUM(size) FROM ledger_rollup WHERE uid=?1)<=${limit}
 ELSE NOT EXISTS(SELECT 1 FROM lentries WHERE uid=?1 LIMIT 1 OFFSET ${limit}) END`;
}
function pageTotals(q,uid){
 return q.prepare('SELECT acc,size,n,i,o,tags,income,spent,last FROM ledger_rollup WHERE uid=? AND size>0 ORDER BY acc').bind(uid);
}
// Scope identifiers come from the authenticated session. Only the fixed predicates
// below are composed into SQL. Offset-free seeks preserve ties on the posting date.
const monthNames=Array.from({length:12},(_,i)=>new Date(Date.UTC(2024,i,10)).toLocaleDateString('en-IN',{month:'short',timeZone:'UTC'}));
function searchText(){
 const n='CAST(amt/100 AS INTEGER)',frac="printf('.%02d',amt%100)";
 const group=depth=>{
  if(!depth)return n;
  const units=10**(3+2*(depth-1));
  return 'CASE WHEN '+n+'<'+units+' THEN '+group(depth-1)+' ELSE ('+n+'/'+units+')'+
   Array.from({length:depth},(_,j)=>{const power=depth-j-1;return "||printf(',%0"+(power?2:3)+"d',"+n+"/"+(power?10**(2*power+1):1)+"%"+(power?100:1000)+")"}).join('')+' END';
 };
 const day="substr(d,9,2)||' '||CASE substr(d,6,2) "+monthNames.map((m,i)=>"WHEN '"+String(i+1).padStart(2,'0')+"' THEN '"+m+"'").join(' ')+" ELSE '' END||' '||substr(d,1,4)";
 return "lower(COALESCE(note,'')||' '||COALESCE(cat,'')||' '||accountName||' '||"+day+"||' ₹'||("+group(4)+")||"+frac+"||' '||rtrim(rtrim("+n+"||"+frac+",'0'),'.')||' '||"+n+"||"+frac+")";
}
const ledgerSearchText=searchText();
async function scopedLedger(q,u,b,exporting){
 const f=b.filter||{},term=String(f.query||'').trim().toLowerCase(),after=b.after;
 if(b.scope!==await readOwner(u)||b.lv!==u.lv||!Number.isSafeInteger(b.cursor))return er('Refresh ledger.',409);
 if(!['i','o','n','all'].includes(f.type)||[f.from,f.to].some(d=>d&&!calendarDate(d))||
    after&&(!Number.isSafeInteger(after.id)||typeof after.d!=='string'||f.due&&!exporting&&typeof after.due!=='string'))return er('Invalid selection.');
 const args=[u.id],param=x=>{args.push(x);return '?'+args.length};
 const dates=[];
 if(f.from)dates.push('d>='+param(f.from));
 const end=f.to?param(f.to):null;
 if(end)dates.push('d<='+end);
 if(f.due)dates.push("due IS NOT NULL AND due<>''");
 const period=dates.join(' AND ')||'1';
 const preds=[period];
 // Old readers expect posted rows only. Opt-in reports count every
 // matching row for pagination, but money totals always exclude pend=1.
 const pendingSection=exporting&&b.pendingSection===1;
 if(exporting&&!pendingSection)preds.push('pend=0');
 if(f.type==='n')preds.push('pend=1');
 else if(f.type!=='all')preds.push('dir='+param(f.type));
 if(term){
  let target=ledgerSearchText;
  // SQLite lower() folds ASCII only. Handle ordinary non-ASCII case pairs too.
  const pairs=[...new Set([...term].filter(x=>x.charCodeAt(0)>127&&x.toUpperCase()!==x))];
  if(pairs.length>32)return er('Please use a shorter search.');
  for(const ch of pairs)target='replace('+target+','+param(ch.toUpperCase())+','+param(ch)+')';
  preds.push('instr('+target+','+param(term)+')>0');
 }
 const matched=preds.join(' AND '),order=f.due&&!exporting?'due,d DESC,id DESC':exporting?'d,id':'d DESC,id DESC';
 const base="WITH base AS (SELECT l.*,COALESCE(a.name,'Cash') accountName,CASE WHEN l.pend=0 AND COALESCE(a.kind,'b') NOT IN ('c','l') THEN CASE l.dir WHEN 'i' THEN l.amt ELSE -l.amt END ELSE 0 END movement FROM lentries l LEFT JOIN laccts a ON a.id=l.acc AND a.uid=l.uid WHERE l.uid=?1)";
 const check=q.prepare('SELECT lv,(SELECT COALESCE(MAX(seq),0) FROM ledger_changes WHERE uid=?1) cursor FROM users WHERE id=?1').bind(u.id);
 // A date upper bound is safe before the running window. A lower bound
 // would drop the movements that make up the opening balance.
 const through=end&&(!f.from||f.from<=f.to)?' WHERE d<='+end:'';
 const summary=exporting&&!after&&!term&&!f.from&&!f.to&&!f.due&&f.type==='all';
 if(summary)await ensureRollup(q,u.id);
 const stats=after?q.prepare('SELECT 1'):summary?q.prepare(`SELECT COALESCE(SUM(${pendingSection?'size':'n'}),0) n,COALESCE(SUM(i-o),0) net,COALESCE(SUM(i),0) i,COALESCE(SUM(o),0) o,
  COALESCE(SUM(CASE WHEN a.kind IN ('c','l') THEN 0 ELSE i-o END),0) closing,0 prior
  FROM ledger_rollup r LEFT JOIN laccts a ON a.uid=r.uid AND a.id=r.acc WHERE r.uid=?`).bind(u.id):q.prepare(base+', flags AS (SELECT pend,dir,d,due,amt,movement,CASE WHEN ('+matched+') THEN 1 ELSE 0 END hit FROM base'+through+') SELECT COUNT(CASE WHEN hit THEN 1 END) n,COALESCE(SUM(CASE WHEN hit AND pend=0 THEN CASE dir WHEN \'i\' THEN amt ELSE -amt END ELSE 0 END),0) net,'+
  ['i','o'].map(k=>"COALESCE(SUM(CASE WHEN ("+period+") AND pend=0 AND dir='"+k+"' THEN amt ELSE 0 END),0) "+k).join(',')+
  ',COALESCE(SUM(CASE WHEN '+(end?'d<='+end:'1')+' THEN movement ELSE 0 END),0) closing,'+
  'COALESCE(SUM(CASE WHEN '+(f.from?'d<?2':'0')+' THEN movement ELSE 0 END),0) prior FROM flags').bind(...args);
 let seek='';
 if(after){
  const bound='(d,id)'+(exporting?'>':'<')+'('+param(after.d)+','+param(after.id)+')';
  if(f.due&&!exporting){const a=param(after.due);seek=' AND (due>'+a+' OR (due='+a+' AND '+bound+'))'}
  else seek=' AND '+bound;
 }
 const fields=b.compact===1?'id,dir,amt,cat,note,d,acc,due,pend':pageFields;
 const source=term?base+' SELECT '+fields+' FROM base WHERE ':'SELECT '+fields+' FROM lentries WHERE uid=?1 AND ';
 const sql=exporting?source+matched+seek+' ORDER BY '+order+' LIMIT 1000':
  base+', running AS (SELECT *,SUM(movement) OVER (ORDER BY d,id ROWS UNBOUNDED PRECEDING) running FROM base'+through+') SELECT '+pageFields+',running FROM running WHERE '+matched+seek+' ORDER BY '+order+' LIMIT 50';
 const [state,totals,page]=await q.batch([check,stats,q.prepare(sql).bind(...args)]);
 const meta=state.results[0];
 if(!meta||meta.lv!==b.lv||meta.cursor!==b.cursor)return er('Ledger changed. Refresh before continuing.',409);
 return J({...meta,pendingSection:pendingSection?1:undefined,stats:after?undefined:totals.results[0],rows:page.results});
}

const main=async(req,env,ctx)=>{
const url=new URL(req.url),p=url.pathname,q=env.DB;
if(req.method==='OPTIONS')return new Response(null,{headers:H});
{const ip=req.headers.get('cf-connecting-ip')||'?';   // runs before any database work, so a flood costs almost nothing
 if(String(env.BLOCKED_IPS||'').split(',').map(x=>x.trim()).filter(Boolean).includes(ip))return er('Blocked.',403);   // BLOCKED_IPS: optional, comma separated, set in Worker variables
 if(flood(ip))return er('Too many requests. Please wait a minute and try again.',429);
 if(+(req.headers.get('content-length')||0)>262144)return er('Request too large.',413)}
await init(q,env);
if(p==='/ws'){const w=(await q.prepare('DELETE FROM wst WHERE h=? AND exp>? RETURNING uid').bind(await th(url.searchParams.get('t')||''),Date.now()).all()).results[0];   // a ticket works once, for 60 seconds
 const u=w&&await q.prepare('SELECT id FROM users WHERE id=? AND dis=0').bind(w.uid).first();return u?hub(env,u.id).fetch(req):new Response('no',{status:401})}
if(req.method!=='POST')return er('Not found',404);
const raw=await req.text();if(raw.length>262144)return er('Request too large.',413);const b=(()=>{try{return JSON.parse(raw)||{}}catch(e){return{}}})();   // raw kept so /sms still works when the SMS text breaks the JSON
if(p==='/signup'||p==='/login')return er('Password sign in is turned off. Tap Continue with Google.',410);
if(p==='/google'||p==='/google/finish'||p==='/google/recovery'){const ik='gl:'+(req.headers.get('cf-connecting-ip')||'?');if(!await rlOk(q,ik,20,WIN15))return er('Too many attempts. Try again after 15 minutes.',429);
 const g=await gVerify(env,b.cred);if(!g){await rlFail(q,ik,WIN15);return er('Google sign in failed. Please try again.',401)}
 const out=async u=>{if(u.dis){await lg(q,'user','login_blocked',u.ph);return er('This account is disabled. Contact the admin.',403)}
  const nt=await newSess(q,u.id,req,g.sub,u.tfon,u.tfs);if(!nt)return er('Account changed. Sign in again.',409);
  await q.prepare('UPDATE users SET lastin=?,gonly=1 WHERE id=? AND gsub=?').bind(Date.now(),u.id,g.sub).run();await lg(q,'user','login_google',u.ph);return J({token:nt,name:u.name,phone:u.ph})};
 const byG=await q.prepare('SELECT * FROM users WHERE gsub=?').bind(g.sub).first();
 const recovery=p==='/google/recovery',request=async x=>{
  if(!env.ADMIN_TOTP)return er('Recovery is unavailable. Contact the administrator.',503);
  if(x.dis||!x.tfon)return er('Recovery is unavailable for this account.',403);
  return J(await tfReq(q,x))};
 if(byG){if(recovery)return request(byG);if(byG.tfon&&!byG.dis){const g2=await tfaGate(env,q,byG,b);if(g2.need)return J({tfa:1});if(g2.err)return g2.err}return out(byG)}   // already linked: Google is the sign in, plus the authenticator code when 2FA is on
 if(p==='/google')return J({need:1,name:g.name,email:g.email});   // first time: the app now asks for a mobile number
 const ph=ph10(b.phone);if(ph.length!==10)return er('Enter a 10-digit mobile number.');
 const ex=await q.prepare('SELECT * FROM users WHERE ph=?').bind(ph).first();
 if(ex){   // existing account: link Google once, but only with the account's own password (and 2FA code if on)
  if(ex.gsub)return er('This mobile is linked to a different Google account.',409);
  const rl=!!ex.gonly&&ex.gre>Date.now();   // New relink windows always require a specific admin-confirmed destination.
  if(rl&&String(b.name||'').trim().toLowerCase().replace(/\s+/g,' ')!==String(ex.name||'').trim().toLowerCase().replace(/\s+/g,' '))return er('Enter your name exactly as registered on this mobile.',400);
  if(rl&&ex.grm&&String(g.email||'').toLowerCase()!==String(ex.grm).toLowerCase())return er('Use the Gmail the admin verified for you.',403);
   if(rl&&await q.prepare('SELECT 1 FROM users WHERE gsub=? AND id<>?').bind(g.sub,ex.id).first())return er('This Google account is already linked to another Bright Khata account.',409);
  if(ex.gonly&&!rl)return er('The relink window expired. Ask the admin to verify you and renew it.',409);
  const lk='login:'+ph;if(!await rlOk(q,lk,10,WIN15))return er('Too many wrong attempts. Try again after 15 minutes.',429);
  if(!rl){if(!b.password)return recovery?er('Account proof required.',403):J({pw:1});   // this mobile already has an account: the app now asks for its password
   if(!safeEq(ex.pw,await hash(String(b.password||''),ex.salt))&&!(ex.tpw&&ex.tpx>Date.now()&&safeEq(ex.tpw,await hash(String(b.password).trim().toUpperCase(),ex.salt)))){await rlFail(q,lk,WIN15);await lg(q,'user','login_fail',ph);return er('Wrong mobile or password.',401)}}
  if(ex.dis){await lg(q,'user','login_blocked',ph);return er('This account is disabled. Contact the admin.',403)}
  if(recovery)return rl&&!ex.grm?er('Ask the admin to verify the destination first.',403):request(ex);
  if(ex.tfon){const gate=await tfaGate(env,q,ex,b);if(gate.need)return J({tfa:1});if(gate.err)return gate.err}
  const link=await q.prepare('UPDATE users SET gsub=?,gem=?,gre=0,grm=NULL,gonly=1,tpw=NULL,tpx=0 WHERE id=? AND dis=0 AND gsub IS NULL AND gonly=? AND grm IS ? AND gre=? AND (gonly=0 OR gre>?) AND tfon=? AND tfs IS ? AND pw IS ? AND tpw IS ?').bind(g.sub,g.email,ex.id,ex.gonly,ex.grm,ex.gre,Date.now(),ex.tfon,ex.tfs,ex.pw,ex.tpw).run();
  if(!link.meta.changes)return er('Account changed. Sign in again.',409);
  await lg(q,'user','google_link',ph);return out(ex)}
 if(recovery)return er('Recovery requires an existing account.',403);
 // new account (same rules as /signup)
 const name=String(b.name||g.name||'').trim().slice(0,40),pw=String(b.password||'');
 if(!name)return er('Enter your name.');if(pw&&pw.length<6)return er('Password must be at least 6 characters.');   // the password is optional here: a Google account has none until it sets one
 if(!b.consent||b.consent.age!==1||b.consent.terms!==1)return er('Please confirm you are 18 or older and agree to the Terms and Privacy Policy.',400);
 const salt=crypto.randomUUID(),tok=crypto.randomUUID()+crypto.randomUUID();
 {const sip='su:'+(req.headers.get('cf-connecting-ip')||'?');   // fake-account guard: only counts when an account is really about to be created
  if(!await throttle(q,sip,+env.SIGNUP_IP_DAY||10,864e5)||!await throttle(q,'su:all',+env.SIGNUP_HOUR||100,36e5)){await lg(q,'user','signup_blocked',ph);return er('Too many new accounts right now. Please try again later.',429)}}
 await q.prepare('INSERT INTO users(ph,name,salt,pw,tok,created,lastin,gsub,gem,gonly) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(ph,name,salt,await hash(pw||crypto.randomUUID()+crypto.randomUUID(),salt),await th(tok),Date.now(),Date.now(),g.sub,g.email,1).run();
 await lg(q,'user','signup_google',ph);await q.prepare('INSERT INTO consents(ph,v,at) VALUES(?,?,?)').bind(ph,String(b.consent.v||'').slice(0,20),Date.now()).run();
 await bump(env,'id IN (SELECT uid FROM parties WHERE ph=?)',ph);
 const nu=await q.prepare('SELECT id FROM users WHERE ph=? AND gsub=?').bind(ph,g.sub).first(),nt=nu&&await newSess(q,nu.id,req,g.sub);
 return nt?J({token:nt,name,phone:ph}):er('Account changed. Sign in again.',409)}
if(p==='/sms'||p==='/forgot')return er('Password reset by SMS is turned off. Sign in with Google.',410);   // forgot-password SMS-to-admin flow removed

if(p==='/tfa/reset')return er('Password reset is turned off. Sign in with Google.',410);
if(p==='/tfa/lost'){const ph=ph10(b.phone),lk='login:'+ph;if(!await rlOk(q,lk,10,WIN15))return er('Too many wrong attempts. Try again after 15 minutes.',429);
 const x=await q.prepare('SELECT * FROM users WHERE ph=?').bind(ph).first();
 if(!x||x.gonly||x.gsub||!b.password||!(safeEq(x.pw,await hash(String(b.password||''),x.salt))||await findTemp(q,x.ph,b.password))){await rlFail(q,lk,WIN15);return er('Wrong mobile or password.',401)}
 if(x.dis)return er('This account is disabled. Contact the admin.',403);if(!x.tfon)return er('2FA is not on for this account.');
 return J(await tfReq(q,x))}
if(p==='/app/ver'){const r=await q.prepare("SELECT v FROM meta WHERE k='fu'").first();let fu=null;try{fu=r&&JSON.parse(r.v)}catch(e){}return J({fu:fu||null})}   // public: the admin's "update now" popup, if any
if(p==='/admin'){const ak='adm:'+(req.headers.get('cf-connecting-ip')||'?'),ao=String(env.ADMIN_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean);   // ADMIN_ORIGINS: the only site(s) the admin panel may be opened from
 if(ao.length&&!ao.includes(req.headers.get('origin')||''))return er('Not allowed from here.',403);
 if(!await rlOk(q,ak,8,WIN15))return er('Too many wrong attempts. Try again after 15 minutes.',429);if(!env.ADMIN_KEY)return er('Admin is not set up.',403);
 if(b.act==='login'){const al='al:'+(req.headers.get('cf-connecting-ip')||'?');if(!await throttle(q,al,8,WIN15))return er('Too many wrong attempts. Try again after 15 minutes.',429);
   if(!safeEq(b.key||'',env.ADMIN_KEY)){await rlFail(q,ak,WIN15);await lg(q,'admin','bad_key');return er('Wrong admin key.',403)}
  if(env.ADMIN_TOTP&&!await adminStep(q,env,b.code)){await rlFail(q,ak,WIN15);await lg(q,'admin','bad_code');return er('Wrong or reused admin code.',403)}
  await q.prepare('DELETE FROM rl WHERE k=?').bind(al).run();await lg(q,'admin','login');return J({tok:await admTok(env)})}
 if(!await admOk(env,b.tok)){await rlFail(q,ak,WIN15);return er('Admin session expired. Sign in again.',401)}
 if(['gunlink','grenew','tfoff'].includes(b.act)){
  if(!env.ADMIN_TOTP)return er('Configure admin two-step verification before using recovery.',503);
  if(b.confirmed!==true)return er('Independent ownership verification is required.');
  if(!await adminStep(q,env,b.code)){await rlFail(q,ak,WIN15);await lg(q,'admin','bad_code');return er('Enter a fresh admin authenticator code. Wait for the next code if already used.')}}
 // Legacy admin distinguishes Used from Reset by the presence of a code.
 if(b.act==='list')return J({tf:await tfPending(q),reqs:(await q.prepare('SELECT id,ph phone,name,at,done,acc,auto,CASE WHEN done=0 THEN tp WHEN length(tp)>0 THEN char(8226) END code,at+864e5 exp FROM resets ORDER BY at DESC LIMIT 100').all()).results});
 if(b.act==='accept'||b.act==='reset'){const r0=await q.prepare('SELECT ph,at,tp,done FROM resets WHERE id=?').bind(+b.id).first();if(!r0)return er('Request not found.',404);
  if(r0.tp){   // new flow: the user sent an SMS from their registered number, the admin checked it and accepts
   if(r0.done)return er('This temporary password was already used.');if(Date.now()-r0.at>TMPMS)return er('This request expired. Ask the user to send a new one.');
   if(b.code&&!safeEq(String(b.code).trim().toUpperCase(),r0.tp))return er('The code does not match this request.');
   await q.prepare('UPDATE resets SET acc=1 WHERE id=?').bind(+b.id).run();await lg(q,'admin','accept',r0.ph);return J({ok:1,accepted:1})}}
 if(b.act==='reset'){
  const pw=String(b.pw||''),id=+b.id;
  if(pw.length<6)return er('Password must be at least 6 characters.');
  const salt=crypto.randomUUID(),password=await hash(pw,salt);
  // A new salt marks only the account that won the one-time request.
  // Keep credential rotation, revocation and consumption in one D1 batch.
  const target='SELECT id FROM users WHERE salt=? AND ph=(SELECT ph FROM resets WHERE id=?)';
  let result;
  try{result=await q.batch([
   q.prepare(`UPDATE users SET salt=?,pw=?,gonly=0,tpw=NULL,tpx=0 WHERE ph=(
    SELECT ph FROM resets WHERE id=? AND done=0 AND COALESCE(tp,'')=''
   ) RETURNING ph`).bind(salt,password,id),
   q.prepare('DELETE FROM sess WHERE uid IN ('+target+')').bind(salt,id),
   q.prepare('DELETE FROM push_subs WHERE uid IN ('+target+')').bind(salt,id),
   q.prepare('UPDATE resets SET done=1 WHERE id=? AND EXISTS('+target+')').bind(id,salt,id)
  ])}catch{return er('Reset incomplete. Refresh and verify the request.',409)}
  const updated=result[0].results[0];
  if(!updated)return er('Request unavailable or already completed.',409);
  await lg(q,'admin','reset',updated.ph);return J({ok:1})}
 if(b.act==='dismiss'){await q.prepare('DELETE FROM resets WHERE id=?').bind(+b.id).run();await lg(q,'admin','dismiss');return J({ok:1})}
 if(b.act==='tflist')return J({reqs:await tfPending(q)});
 if(b.act==='tfoff'){const ph=ph10(b.phone),x=await q.prepare('SELECT * FROM users WHERE ph=?').bind(ph).first();
  if(!x||!x.tfon||x.dis||!Number.isSafeInteger(b.id))return er('Active account and pending request required.',409);
  const binding=await tfBinding(x);
  const r=await recoveryChange(q,x,marker=>q.prepare('UPDATE users SET tok=?,tfon=0,tfs=NULL,tfl=0 WHERE id=? AND dis=0 AND tfon=1 AND tfs=? AND gsub IS ? AND grm IS ? AND pw IS ? AND EXISTS (SELECT 1 FROM tfreq WHERE id=? AND ph=? AND done=0 AND at>? AND tp=?)').bind(marker,x.id,x.tfs,x.gsub,x.grm,x.pw,b.id,ph,Date.now()-TMPMS,binding),true);
  if(!r.meta.changes)return er('Request expired, cancelled or changed. Ask for a new request.',409);

  await bump(env,'id=?',x.id);await lg(q,'admin','tfa_off',ph,'verified request '+b.id);return J({ok:1})}
 if(b.act==='temppw'){const ph=ph10(b.phone),x=await q.prepare('SELECT id,salt,gsub,gonly,dis FROM users WHERE ph=?').bind(ph).first();if(!x)return er('User not found.',404);
  if(x.gsub||x.gonly)return er('A temporary password is only for old accounts without Gmail.');if(x.dis)return er('Enable this account first.');
  const pw=tcode(),exp=Date.now()+18e5;const issued=await q.prepare('UPDATE users SET tpw=?,tpx=? WHERE id=? AND salt IS ? AND dis=0 AND gsub IS NULL AND gonly=0').bind(await hash(pw,x.salt),exp,x.id,x.salt).run();
  if(!issued.meta.changes)return er('Account changed. Refresh before trying again.',409);
  await lg(q,'admin','temp_pw',ph,'valid 30 min');return J({ok:1,pw,exp})}
 if(b.act==='gunlink'||b.act==='grenew'){const ph=ph10(b.phone),renew=b.act==='grenew',email=String(b.email||'').trim().toLowerCase();
  if(email.length>120||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return er('Enter the verified Google email.');
  const x=await q.prepare('SELECT id,gsub,gonly,gre,dis FROM users WHERE ph=?').bind(ph).first();if(!x)return er('User not found.',404);
  if(x.dis||(renew?(x.gsub||!x.gonly||x.gre>Date.now()):!x.gsub))return er('Account cannot be relinked now. Refresh users.',409);
  if(await q.prepare('SELECT id FROM users WHERE lower(gem)=? AND id<>?').bind(email,x.id).first())return er('This email is already linked to another account.',409);
  const exp=Date.now()+18e5;
  const r=await recoveryChange(q,x,marker=>q.prepare('UPDATE users SET tok=?,gsub=NULL,gem=NULL,gre=?,grm=?,gonly=1 WHERE id=? AND gsub IS ? AND gre=? AND gonly=? AND dis=0').bind(marker,exp,email,x.id,x.gsub,x.gre,x.gonly));
  if(!r.meta.changes)return er('Account changed. Refresh users.',409);
  await bump(env,'id=?',x.id);await lg(q,'admin',renew?'google_renew':'google_unlink',ph,'30 min restricted relink window');return J({ok:1,relink:1,exp})}
 if(b.act==='tfdismiss'){await q.prepare('UPDATE tfreq SET done=1 WHERE id=? AND done=0').bind(+b.id).run();await lg(q,'admin','tfa_dismiss');return J({ok:1})}
 if(b.act==='users'){const s=String(b.q||'').trim().slice(0,40),pat=s?'%'+s+'%':'',off=Math.max(0,+b.off||0);
  const r=await q.prepare("SELECT u.id,u.ph,u.name,u.dis,u.tfon,u.gem,u.gonly,u.gre,u.created,u.lastin,(SELECT COUNT(*) FROM parties p WHERE p.uid=u.id) pc,(SELECT COUNT(*) FROM entries e WHERE e.a=u.ph)+(SELECT COUNT(*) FROM entries e WHERE e.b=u.ph)-(SELECT COUNT(*) FROM entries e WHERE e.a=u.ph AND e.b=u.ph) ec FROM users u WHERE ?1='' OR u.ph LIKE ?1 OR u.name LIKE ?1 ORDER BY u.id DESC LIMIT 50 OFFSET ?2").bind(pat,off).all();
  const t=await q.prepare("SELECT COUNT(*) n FROM users u WHERE ?1='' OR u.ph LIKE ?1 OR u.name LIKE ?1").bind(pat).first();return J({users:r.results,total:t.n})}
 if(b.act==='disable'){const ph=ph10(b.phone),on=b.on?1:0,x=await q.prepare('SELECT id FROM users WHERE ph=?').bind(ph).first();if(!x)return er('User not found.',404);
  if(on){await q.prepare('UPDATE users SET dis=1 WHERE id=?').bind(x.id).run();await killSess(q,x.id)}   // new token signs them out everywhere
  else await q.prepare('UPDATE users SET dis=0 WHERE id=?').bind(x.id).run();
  await lg(q,'admin',on?'disable':'enable',ph);return J({ok:1})}
 if(b.act==='deluser'){const ph=ph10(b.phone),x=await q.prepare('SELECT id FROM users WHERE ph=?').bind(ph).first();if(!x)return er('User not found.',404);
  const d=(sql,...a)=>q.prepare(sql).bind(...a).run();
  if(b.entries){await d('DELETE FROM lentries WHERE own=0 AND eid IN (SELECT id FROM entries WHERE a=? OR b=?)',ph,ph);await d('DELETE FROM entries WHERE a=? OR b=?',ph,ph)}   // optional: other people lose these entries too
  await d('DELETE FROM sess WHERE uid=?',x.id);await d('DELETE FROM push_subs WHERE uid=?',x.id);await d('DELETE FROM parties WHERE uid=?',x.id);await d('DELETE FROM cuts WHERE uid=?',x.id);await d('DELETE FROM cutx WHERE uid=?',x.id);await d('DELETE FROM blocks WHERE uid=?',x.id);await d('DELETE FROM notes WHERE uid=?',x.id);await d('DELETE FROM resets WHERE ph=?',ph);await d('DELETE FROM tfreq WHERE ph=?',ph);await d('DELETE FROM khren WHERE a=? OR b=?',ph,ph);await d('DELETE FROM khdel WHERE a=? OR b=?',ph,ph);await d('DELETE FROM oldreq WHERE a=? OR b=?',ph,ph);await d('DELETE FROM lentries WHERE uid=?',x.id);await d('DELETE FROM laccts WHERE uid=?',x.id);await d('DELETE FROM ledgers WHERE uid=?',x.id);await d('DELETE FROM receipts WHERE uid=?',x.id);await d('DELETE FROM users WHERE id=?',x.id);
  await bump(env,'id IN (SELECT uid FROM parties WHERE ph=?)',ph);await lg(q,'admin','delete_user',ph,b.entries?'entries deleted':'entries kept');return J({ok:1})}
 if(b.act==='binlist'){
  const before=Number(b.before||0);
  if(!Number.isSafeInteger(before)||before<0)return er('Invalid archive cursor.');
  const r=await q.prepare(`SELECT id,a,b,k,at,n,at+?1 exp,
    (SELECT name FROM users WHERE ph=khbin.a) an,(SELECT name FROM users WHERE ph=khbin.b) bn,
    CASE WHEN json_valid(ent) THEN json_type(ent)='array' ELSE 0 END legacy
    FROM khbin WHERE at>=?2 AND (?3=0 OR id<?3)
    AND NOT EXISTS(SELECT 1 FROM meta WHERE k='khrestored:'||khbin.id)
    ORDER BY id DESC LIMIT 101`).bind(KBIN,Date.now()-KBIN,before).all();
  return J({rows:r.results.slice(0,100),next:r.results.length>100?r.results[99].id:0})}
 if(b.act==='binrestore')return binRestore(env,q,+b.id);
 if(b.act==='fuget'){const r=await q.prepare("SELECT v FROM meta WHERE k='fu'").first();let fu=null;try{fu=r&&JSON.parse(r.v)}catch(e){}return J({fu:fu||null})}
 if(b.act==='fuclear'){await q.prepare("DELETE FROM meta WHERE k='fu'").run();await lg(q,'admin','fu_clear');return J({ok:1})}
 if(b.act==='fuset'){const t=String(b.text||'').trim().slice(0,300),fo=b.force?1:0,mn=String(b.min||'').trim(),mv=/^\d+(\.\d+)*$/.test(mn)&&mn.length<=20?mn:'';   // min = target BUILD; users on it or newer stop getting the popup by themselves
  await q.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('fu',?)").bind(JSON.stringify({id:Date.now(),msg:t,force:fo,min:mv||null})).run();
  await bg(queueFanout(env,{msg:{detail:t||'A Bright Khata update is available.'}}));await lg(q,'admin','fu_set',null,(fo?'force: ':'')+t.slice(0,60));return J({ok:1})}
 if(b.act==='notice'){const t=String(b.text||'').trim().slice(0,300);if(!t)return er('Write the notice first.');
  // UID 0 is reserved for admin receipts. Delivery can resume independently.
  const op=b.operationId;
  if(typeof op!=='string'||!/^[a-zA-Z0-9_-]{16,64}$/.test(op))return er('Refresh before sending a notice.',409);
  const result=await createOnce(q,0,op,await th('notice:'+t),[
   q.prepare("INSERT INTO notes(uid,kind,ph,name,amt,at) SELECT id,'msg','',?,0,? FROM users WHERE dis=0").bind(t,Date.now()),
   q.prepare('UPDATE users SET rev=rev+1 WHERE dis=0')]);
  if(result instanceof Response)return result;
  wakeBell(env);await bg(queueFanout(env,{pingAll:true}));await bg(lg(q,'admin','notice',null,t.slice(0,80)));
  return J({ok:1,sent:result[0].meta.changes})}
 if(b.act==='export'){if(!await throttle(q,'admexp',6,36e5))return er('Too many exports. Try again in an hour.',429);const m={users:'SELECT id,ph,name,upi,dis,created,lastin FROM users ORDER BY id',parties:'SELECT p.id,p.uid,u.ph owner,p.ph,p.n FROM parties p LEFT JOIN users u ON u.id=p.uid ORDER BY p.id',entries:'SELECT * FROM entries ORDER BY id'}[b.what];if(!m)return er('Unknown export.');
  const r=await q.prepare(m+' LIMIT 100000').all();await lg(q,'admin','export',null,b.what);return J({rows:r.results})}
 if(b.act==='logs'){const w=b.who==='user'?'user':'admin',ph=ph10(b.phone),off=Math.max(0,+b.off||0);
  const r=await q.prepare("SELECT id,at,kind,ph,info FROM logs WHERE who=?1 AND (?2='' OR ph=?2) ORDER BY id DESC LIMIT 100 OFFSET ?3").bind(w,ph,off).all();return J({rows:r.results})}
 return er('Unknown action.')}
// the push worker reports a replaced subscription while the app is closed; the old address + its secret prove it is the same device. Only updates, never adds.
if(p==='/push/swap'){const k=b.sub&&b.sub.keys||{},ep=String(b.sub&&b.sub.endpoint||''),old=String(b.old||''),au=String(b.auth||'');if(!old||!au||!await validSubscription(ep,k))return er('Bad subscription.');
 // Keep the registration generation so queued events survive key rotation.
 // A replay after losing the HTTP response must not mutate a different login.
 const changed=()=>er('Subscription changed. Open the app to refresh.',409);
 const previous=await q.prepare(`SELECT id,at,(SELECT v FROM meta WHERE k='ps:'||id) session
  FROM push_subs WHERE ep=? AND a=?`).bind(old,au).first();
 if(!previous){
  const current=await q.prepare("SELECT v FROM meta WHERE k='ps:'||(SELECT id FROM push_subs WHERE ep=? AND p=? AND a=?)").bind(ep,k.p256dh,k.auth).first();
  return current&&b.binding===await pushBinding(current.v)?J({ok:1}):changed();
 }
 if(!previous.session||b.binding&&b.binding!==await pushBinding(previous.session))return changed();
 const r=await q.prepare('UPDATE OR IGNORE push_subs SET ep=?,p=?,a=? WHERE id=? AND at=? AND ep=? AND a=?')
  .bind(ep,k.p256dh,k.auth,previous.id,previous.at,old,au).run();
 return r.meta.changes?J({ok:1}):changed()}
const t=(req.headers.get('authorization')||'').slice(7),u=await authTok(q,t);
// A stale token may revoke only its own push binding. API access still fails.
if(!u&&t&&p==='/logout')await q.prepare("DELETE FROM push_subs WHERE EXISTS(SELECT 1 FROM meta WHERE k='ps:'||push_subs.id AND v=?)").bind(await th(t)).run();
if(!u)return er('Please sign in again.',401);
if(u.dis)return er('This account is disabled. Contact the admin.',401);
if(['/ledger/open','/ledger/add','/ledger/edit','/ledger/revise','/ledger/transfer','/entry','/entry/copy','/entry/party-copy','/entry/edit'].includes(p)){
 for(const v of [b.date,b.due])if(v!=null&&v!==''&&!calendarDate(v))return er('Enter a valid calendar date.');
}
// Normal .83 entries explicitly select lacc (including zero for Cash).
// An account-less legacy create could be either half of an unsafe copy/move.
// Never guess from amounts or notes. Reject before receipt replay so an old move cannot continue to deletion.
if(p==='/entry'&&(b.lacc===undefined||b.sourceId!==undefined))
 return er('Update the app and reopen the source entry before copying or moving.',409);
const copying=p==='/entry/khata'&&b.mode!=='move';
const accountWrite=p==='/ledger/open'||p==='/ledger/acc'&&['add','edit','default','undefault'].includes(b.act);
const op=accountWrite||copying||['/entry/copy','/entry','/entry/move','/entry/party-copy','/ledger/add','/ledger/transfer'].includes(p)?b.operationId:undefined;
if(copying&&!op)return er('Refresh the app before copying this entry.',409);
if(op!==undefined&&(typeof op!=='string'||!(/^[a-zA-Z0-9_-]{16,64}$/).test(op)))return er('Invalid save identifier.');
const digest=op?await th(p+' '+raw):null;
if(p==='/pending/status'){
 if(b.scope!==await readOwner(u)||typeof b.id!=='string'||!/^[a-zA-Z0-9_-]{16,64}$/.test(b.id))return er('Refresh the signed-in account.',409);
 const saved=await q.prepare('SELECT digest FROM receipts WHERE uid=? AND op=?').bind(u.id,b.id).first();
 // Absence cannot distinguish an interrupted write from one still running.
 return J({committed:!!saved&&saved.digest===b.digest});
}
if(p==='/pending/key'){
 const scope=await readOwner(u);
 if(b.scope!==scope)return er('Refresh the signed-in account.',409);
 let key=await q.prepare('SELECT secret FROM pending_keys WHERE uid=?').bind(u.id).first();
 if(!key){
  const created=await q.batch([
   q.prepare('INSERT OR IGNORE INTO pending_keys SELECT id,? FROM users WHERE id=? AND ph=?').bind(await th(newTok()),u.id,u.ph),
   q.prepare('SELECT secret FROM pending_keys WHERE uid=?').bind(u.id)
  ]);
  key=created[1].results[0];
 }
 if(!key)return er('Sign in again.',401);
 return J(key);
}
// A review-only journal is never a server receipt. Do not replay against a
// newer financial state. Per-row compare-and-set checks are still required.
if(op&&b.pendingOwner!==undefined&&b.pendingOwner!==await readOwner(u))return er('Pending transaction belongs to a different account.',409);
if(op){
 const saved=await q.prepare('SELECT digest FROM receipts WHERE uid=? AND op=?').bind(u.id,op).first();
 if(saved)return saved.digest===digest?J({ok:1,replayed:true}):er('Save identifier already used for different data.',409);
}


// A committed operation may still replay its receipt above.
if(p==='/entry/move'||p==='/entry/khata'&&b.mode==='move')return er('Moving entries is disabled. Refresh and use Copy entry.',409);
if(b.reviewVersion!==undefined&&(b.reviewVersion?.rev!==u.rev||b.reviewVersion?.lv!==u.lv||b.pendingOwner!==await readOwner(u)))
 return er('Account changed. Refresh and confirm again.',409);
// Same database batch as the account mutation. An invalid receipt digest
// violates NOT NULL and rolls back the entire batch on a concurrent edit.
async function saveAccount(statements){
 if(!op)return q.batch(statements);
 const claim=q.prepare(`INSERT INTO receipts(uid,op,digest)
  VALUES(?1,?2,CASE WHEN EXISTS(SELECT 1 FROM users WHERE id=?1 AND rev=?3 AND lv=?4) THEN ?5 END)`).bind(u.id,op,u.rev,u.lv,digest);
 try{return (await q.batch([claim,...statements])).slice(1)}
 catch(error){
  const saved=await q.prepare('SELECT digest FROM receipts WHERE uid=? AND op=?').bind(u.id,op).first();
  if(saved)return saved.digest===digest?J({ok:1,replayed:true}):er('Save identifier already used.',409);
  if(/constraint failed: receipts.digest/i.test(String(error)))return er('Account changed. Refresh and confirm again.',409);
  throw error;
 }
}
const todayIST=new Date(Date.now()+19800000).toISOString().slice(0,10);
if(p==='/history'){
 const scope=b.shared?'entries':'lentries';
 if(!Number.isSafeInteger(b.id)||b.id<=0)return er('Invalid selection.');
 const rows=await q.prepare(`SELECT h.id,h.at,h.prior,h.current,h.editor FROM edit_log h
   JOIN ${scope} t ON t.id=h.tid WHERE h.uid=?1 AND h.scope=?2 AND h.tid=?3
   AND ${b.shared?'?4 IN (t.a,t.b) AND (t.id>COALESCE((SELECT cut FROM cuts WHERE uid=?1 AND ph=CASE WHEN t.a=?4 THEN t.b ELSE t.a END),0) OR EXISTS(SELECT 1 FROM cutx WHERE uid=?1 AND eid=t.id))':'t.uid=?4'} AND h.id<?5 ORDER BY h.id DESC LIMIT 51`)
   .bind(u.id,scope,b.id,b.shared?u.ph:u.id,Number.isSafeInteger(b.before)?b.before:Number.MAX_SAFE_INTEGER).all();
 return J({history:rows.results.slice(0,50),more:rows.results.length>50});
}
if(p==='/profile/visibility'){
 const peer=await q.prepare('SELECT ph FROM parties WHERE uid=? AND id=?').bind(u.id,+b.id).first();
 if(!peer||typeof b.visible!=='boolean')return er('Check the linked party.');
 await q.prepare(b.visible?'DELETE FROM upi_hidden WHERE uid=? AND peer=?':'INSERT OR IGNORE INTO upi_hidden(uid,peer) VALUES(?,?)').bind(u.id,peer.ph).run();
 await bump(env,'id=? OR ph=?',u.id,peer.ph);return J({ok:1});
}
const hasNote=v=>typeof v==='string'&&!!v.slice(0,60).replace(/[\s\u200B-\u200D\u2060\uFEFF]/gu,'');
if(['/ledger/add','/ledger/transfer','/entry','/entry/copy','/entry/party-copy','/ledger/open'].includes(p)&&b.date>todayIST)
 return er('Entry date cannot be in the future.');
if(['/ledger/add','/entry','/entry/edit','/entry/copy','/entry/party-copy'].includes(p)&&!hasNote(b.note))return er('Enter a note.');
if(p==='/ledger/transfer'&&(!hasNote(b.in)||!hasNote(b.out)))return er('Enter a transfer note.');
if(p==='/ws/ticket'){const t2=newTok(),R=await q.batch([thrStmt(q,'wst:'+u.id,300,36e5),q.prepare('DELETE FROM wst WHERE exp<?').bind(Date.now()),q.prepare('INSERT INTO wst(h,uid,exp) VALUES(?,?,?)').bind(await th(t2),u.id,Date.now()+6e4)]);if(!thrOk(R[0],300))return er('Too many connections. Try again later.',429);return J({t:t2})}
if(p==='/logout'){await q.batch([q.prepare('DELETE FROM sess WHERE h=?').bind(u._h),
 q.prepare("DELETE FROM push_subs WHERE uid=? AND EXISTS(SELECT 1 FROM meta WHERE k='ps:'||push_subs.id AND v=?)").bind(u.id,u._h)]);return J({ok:1})}
if(p==='/logout/all'){await killSess(q,u.id);return J({ok:1})}
if(p==='/push/open'){
 const ref=String(b.ref||'');
 if(b.binding!==await pushBinding(u._h))return er('Alert unavailable.',404);
 const target=await bellTarget(q,u.id,ref);
 if(!target||target.at&&target.at!==b.at)return er('Alert unavailable.',404);
 return J({type:target.type,id:target.id,note:target.note});
}
if(p==='/push/key')return J({key:env.VAPID_PUBLIC||''});
if(p==='/push/sub'){if(!await throttle(q,'ps:'+u.id,20,36e5))return er('Too many requests. Try again in a while.',429);const sb=b.sub||{},k=sb.keys||{},ep=String(sb.endpoint||'');if(!await validSubscription(ep,k))return er('Bad subscription.');
 const binding=await pushBinding(u._h);
 const [registered]=await q.batch([
  q.prepare(`INSERT INTO push_subs(uid,ep,p,a,at) SELECT uid,?,?,?,? FROM sess WHERE uid=? AND h=?
    ON CONFLICT(ep) DO UPDATE SET uid=excluded.uid,p=excluded.p,a=excluded.a,at=CASE WHEN push_subs.uid=excluded.uid AND push_subs.p=excluded.p AND push_subs.a=excluded.a
     AND (SELECT v FROM meta WHERE k='ps:'||push_subs.id)=? THEN push_subs.at ELSE MAX(push_subs.at+1,excluded.at) END RETURNING id`).bind(ep,String(k.p256dh),String(k.auth),Date.now(),u.id,u._h,u._h),
  q.prepare("INSERT OR REPLACE INTO meta(k,v) SELECT 'ps:'||id,?1 FROM push_subs WHERE uid=?2 AND ep=?3 AND EXISTS(SELECT 1 FROM sess WHERE h=?1 AND uid=?2)").bind(u._h,u.id,ep),
  q.prepare("INSERT OR REPLACE INTO meta(k,v) SELECT 'px:'||id,?1 FROM push_subs WHERE uid=?2 AND ep=?3 AND EXISTS(SELECT 1 FROM sess WHERE uid=?2 AND h=?4)").bind(
   b.background===true?(b.persistent===true?'ongoing':'until:'+(Date.now()+PUSH_WINDOW)):0,u.id,ep,u._h),
  q.prepare("INSERT OR REPLACE INTO meta(k,v) SELECT 'pd:'||id,?1 FROM push_subs WHERE uid=?2 AND ep=?3 AND EXISTS(SELECT 1 FROM sess WHERE uid=?2 AND h=?4)").bind(b.details===true?binding:'',u.id,ep,u._h),
  q.prepare('DELETE FROM push_subs WHERE uid=?1 AND id NOT IN (SELECT id FROM push_subs WHERE uid=?1 ORDER BY at DESC,id DESC LIMIT 5)').bind(u.id)]);
 return registered.results.length?J({ok:1,binding}):er('Please sign in again.',401)}
if(p==='/push/unsub'){await q.prepare("DELETE FROM push_subs WHERE ep=? AND uid=? AND EXISTS(SELECT 1 FROM meta WHERE k='ps:'||push_subs.id AND v=?)").bind(String(b.endpoint||''),u.id,u._h).run();return J({ok:1})}
if(p==='/push/test'){if(!env.VAPID_PUBLIC||!env.VAPID_PRIVATE)return er('Push is not set up on the server yet.',503);const n=await pushSend(env,b.endpoint?'uid=? AND ep=?':'uid=?',b.endpoint?[u.id,String(b.endpoint)]:[u.id],{test:true});return n?J({ok:1,sent:n}):er('No device could be reached. Turn push alerts off and on again.',409)}
if(p==='/lookup'){if(!await throttle(q,'lk:'+u.id,60,36e5))return er('Too many lookups. Try again in a while.',429);const ph=ph10(b.phone);if(ph.length!==10)return er('Enter a 10-digit mobile.');if(ph===u.ph)return er('That is your own number.');
 const x=await q.prepare('SELECT name FROM users WHERE ph=?').bind(ph).first();return J(x?{found:1,name:x.name}:{found:0})} // signed-in users only; returns the name, nothing else

if(p==='/account/delete'){const dk='del:'+u.ph;if(!await rlOk(q,dk,5,WIN15))return er('Too many attempts. Try again after 15 minutes.',429);if(!await proof(env,u,b)){await rlFail(q,dk,WIN15);return er(u.gonly?GFAIL:'Password is wrong.',400)}
 const d=(sql,...a)=>q.prepare(sql).bind(...a).run();
 await bump(env,'id IN (SELECT uid FROM parties WHERE ph=?)',u.ph);   // other sides' screens refresh
 await d('DELETE FROM sess WHERE uid=?',u.id);await d('DELETE FROM push_subs WHERE uid=?',u.id);await d('DELETE FROM parties WHERE uid=?',u.id);await d('DELETE FROM cuts WHERE uid=?',u.id);await d('DELETE FROM cutx WHERE uid=?',u.id);await d('DELETE FROM blocks WHERE uid=?',u.id);await d('DELETE FROM notes WHERE uid=?',u.id);await d('DELETE FROM resets WHERE ph=?',u.ph);await d('DELETE FROM tfreq WHERE ph=?',u.ph);await d('DELETE FROM lentries WHERE uid=?',u.id);await d('DELETE FROM laccts WHERE uid=?',u.id);await d('DELETE FROM ledgers WHERE uid=?',u.id);await d('DELETE FROM receipts WHERE uid=?',u.id);await d('DELETE FROM users WHERE id=?',u.id);   // shared entries stay with the other person
 await lg(q,'user','delete_account',u.ph);return J({ok:1})}
if(p==='/tfa/setup'){if(u.tfon)return er('2FA is already on.');if(!env.TFA_KEY)return er('Secure setup unavailable. Contact the administrator.',503);
 const sec=b32e(crypto.getRandomValues(new Uint8Array(20)));if(!(await q.prepare('UPDATE users SET tfs=?,tfl=0 WHERE id=? AND tfon=0 AND dis=0 AND tfs IS ?').bind(await tfSeal(env,sec),u.id,u.tfs).run()).meta.changes)return er('Setup changed. Start again.',409);   // waits here until the first code is confirmed
 return J({secret:sec,uri:'otpauth://totp/'+encodeURIComponent('Bright Khata')+':'+u.ph+'?secret='+sec+'&issuer='+encodeURIComponent('Bright Khata')+'&algorithm=SHA1&digits=6&period=30'})}
if(p==='/tfa/enable'){if(u.tfon)return er('2FA is already on.');if(!u.tfs)return er('Start the 2FA setup again.');
 const ek='tfe:'+u.ph;if(!await rlOk(q,ek,5,WIN15))return er('Too many wrong tries. Try again after 15 minutes.',429);
 if(!await proof(env,u,b)){await rlFail(q,ek,WIN15);return er(u.gonly?GFAIL:'Password is wrong.',400)}
 const st=await totpStep(b32d(await tfOpen(env,u.tfs)),String(b.code||'').replace(/\D/g,''),0);if(!st){await rlFail(q,ek,WIN15);return er('That code is not right. Type the current 6-digit code from Google Authenticator.',400)}
 if(!(await q.prepare('UPDATE users SET tfon=1,tfl=? WHERE id=? AND dis=0 AND tfon=0 AND tfs=? AND gsub IS ? AND pw IS ?').bind(st,u.id,u.tfs,u.gsub,u.pw).run()).meta.changes)return er('Setup changed. Start again.',409);await killOthers(q,u.id,u._h);await bump(env,'id=?',u.id);await lg(q,'user','tfa_on',u.ph);return J({ok:1})}
if(p==='/tfa/ask'){if(!u.tfon)return er('2FA is not on.');
 const tk='tfa:'+u.ph;if(!await rlOk(q,tk,5,WIN15))return er('Too many attempts. Try again after 15 minutes.',429);
 if(!await proof(env,u,b)){await rlFail(q,tk,WIN15);return er('Confirm your account first.',403)}
 return J(await tfReq(q,u))}
if(p==='/tfa/off'){if(!u.tfon)return er('2FA is not on.');const cd=String(b.code||'').replace(/\D/g,'');if(cd.length!==6)return er('Type the 6-digit code from Google Authenticator.',400);   // the user turns 2FA off themselves with a current code, no admin
 const tk='tfa:'+u.ph;if(!await rlOk(q,tk,5,WIN15))return er('Too many wrong codes. Try again after 15 minutes.',429);   // same counter as sign in
 const st=await totpStep(b32d(await tfOpen(env,u.tfs)),cd,u.tfl);if(!st){await rlFail(q,tk,WIN15);await lg(q,'user','tfa_fail',u.ph);return er('That code is not right. Type the current 6-digit code from Google Authenticator.',400)}
 if(!(await q.prepare('UPDATE users SET tfon=0,tfs=NULL,tfl=0 WHERE id=? AND dis=0 AND tfon=1 AND tfs=? AND tfl<?').bind(u.id,u.tfs,st).run()).meta.changes)return er('Code or account changed. Try again.',409);await q.prepare('UPDATE tfreq SET done=1 WHERE ph=?').bind(u.ph).run();await killOthers(q,u.id,u._h);await bump(env,'id=?',u.id);await lg(q,'user','tfa_off_self',u.ph);return J({ok:1})}
if(p==='/profile'){const name=String(b.name||'').trim().slice(0,40),upi=String(b.upi||'').trim().toLowerCase().slice(0,64);
 if(!name)return er('Enter your name.');if(upi&&!UPI.test(upi))return er('Enter a valid UPI ID like name@bank.');
 await q.prepare('UPDATE users SET name=?,upi=? WHERE id=?').bind(name,upi||null,u.id).run();
 await bump(env,'id=? OR id IN (SELECT uid FROM parties WHERE ph=?)',u.id,u.ph);await lg(q,'user','profile',u.ph);return J({ok:1})}

if(p==='/google/change'){const ck='gch:'+u.ph;if(!await rlOk(q,ck,8,WIN15))return er('Too many attempts. Try again after 15 minutes.',429);   // link or change the Google account: needs the password (and the 2FA code if on), so a stolen session alone cannot re-point sign in
 if(!await proof(env,u,b,'ocred')){await rlFail(q,ck,WIN15);await lg(q,'user','login_fail',u.ph);return er(u.gonly?GFAIL:'Password is wrong.',400)}   // Google-only account: ocred = the current Google, cred = the new one
 const g=await gVerify(env,b.cred);if(!g){await rlFail(q,ck,WIN15);return er('Google sign in failed. Please try again.',401)}
 if(u.gsub===g.sub)return er('This Google account is already linked to your account.',409);
 if(await q.prepare('SELECT 1 FROM users WHERE gsub=? AND id<>?').bind(g.sub,u.id).first())return er('This Google account is already linked to another Bright Khata account.',409);
 if(u.tfon){const gate=await tfaGate(env,q,u,b);if(gate.need)return er('Enter the 6-digit code from Google Authenticator.');if(gate.err)return gate.err}
 const r=await q.prepare('UPDATE users SET gsub=?,gem=?,gonly=1,gre=0,grm=NULL WHERE id=? AND gsub IS ? AND dis=0 AND tfon=? AND tfs IS ? AND pw IS ?').bind(g.sub,g.email,u.id,u.gsub,u.tfon,u.tfs,u.pw).run();
 if(!r.meta.changes)return er('Account changed. Try again.',409);
 await killOthers(q,u.id,u._h);await bump(env,'id=?',u.id);await lg(q,'user',u.gsub?'google_change':'google_link',u.ph,g.email);return J({ok:1,email:g.email})}
if(p==='/password/set'){const nw=String(b.new||'');if(!u.tmp)return er('Not allowed.',403);if(nw.length<6)return er('New password must be at least 6 characters.');
 const salt=crypto.randomUUID();await q.prepare('UPDATE users SET salt=?,pw=?,tmp=0,tpw=NULL,tpx=0 WHERE id=?').bind(salt,await hash(nw,salt),u.id).run();await lg(q,'user','password_set',u.ph);return J({ok:1})}
if(p==='/password')return er('Passwords are turned off. Sign in with Google.',410);

if(p==='/party/delete'){const l=await q.prepare('SELECT ph FROM parties WHERE id=? AND uid=?').bind(+b.id,u.id).first();if(!l)return er('Party not found.',404);
 // trip 1: everything to read, together
 const R=await q.batch([q.prepare('SELECT MAX(id) m FROM entries WHERE '+KPR).bind(u.ph,l.ph),q.prepare('SELECT id FROM users WHERE ph=?').bind(l.ph),q.prepare('SELECT cut FROM cuts WHERE uid=(SELECT id FROM users WHERE ph=?1) AND ph=?2').bind(l.ph,u.ph),q.prepare('SELECT 1 x FROM parties WHERE uid=(SELECT id FROM users WHERE ph=?1) AND ph=?2').bind(l.ph,u.ph)]),
  m=R[0].results[0],o=R[1].results[0],oc=R[2].results[0],op=R[3].results[0];
 if(!o||oc&&!op&&oc.cut>=(m.m||0)){
  const changed=await pairPurge(q,u,l.ph,+b.id,m.m||0);
  if(!changed)return er('Party changed. Refresh before deleting.',409);
  await lg(q,'user','party_purge',u.ph,l.ph);
  await pingRows(env,changed);return J({ok:1,purged:1})
 }
 // trip 2: hide the old entries from me (deleting again hides the old khata again), clear what was shared back to me, drop waiting shares, remove the party
 const key='hide:'+crypto.randomUUID();
 const [claimed]=await q.batch([
  q.prepare('INSERT INTO meta(k,v) SELECT ?1,1 WHERE EXISTS(SELECT 1 FROM users WHERE id=?2 AND rev=?3 AND lv=?4) AND EXISTS(SELECT 1 FROM parties WHERE uid=?2 AND id=?5 AND ph=?6) AND COALESCE((SELECT MAX(id) FROM entries WHERE (a=?8 AND b=?6) OR (a=?6 AND b=?8)),0)=?7 RETURNING k').bind(key,u.id,u.rev,u.lv,+b.id,l.ph,m.m||0,u.ph),
  q.prepare('INSERT INTO cuts(uid,ph,cut) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM meta WHERE k=?) ON CONFLICT(uid,ph) DO UPDATE SET cut=excluded.cut,old=0').bind(u.id,l.ph,m.m||0,key),
  q.prepare('DELETE FROM cutx WHERE uid=?3 AND eid IN (SELECT id FROM entries WHERE '+KPR+') AND EXISTS(SELECT 1 FROM meta WHERE k=?4)').bind(u.ph,l.ph,u.id,key),
  q.prepare('DELETE FROM oldreq WHERE ((a=?1 AND b=?2) OR (a=?2 AND b=?1)) AND EXISTS(SELECT 1 FROM meta WHERE k=?3)').bind(u.ph,l.ph,key),
  q.prepare('DELETE FROM parties WHERE id=? AND uid=? AND EXISTS(SELECT 1 FROM meta WHERE k=?)').bind(+b.id,u.id,key),
  q.prepare('DELETE FROM meta WHERE k=?').bind(key)]);
 if(!claimed.results.length)return er('Party changed. Refresh before deleting.',409);
 if(o)await note(env,o.id,'del',u.ph,u.name,0);   // tell the other person
 await lg(q,'user','party_delete',u.ph,l.ph);await bump(env,'id=?',u.id);return J({ok:1})}

if(p==='/party/rename'){const l=await q.prepare('SELECT ph FROM parties WHERE id=? AND uid=?').bind(+b.id,u.id).first();if(!l)return er('Party not found.',404);
 if(await q.prepare('SELECT 1 FROM blocks WHERE (uid=?1 AND ph=?2) OR (ph=?3 AND uid=(SELECT id FROM users WHERE ph=?2))').bind(u.id,l.ph,u.ph).first())return er('This party is blocked. Unblock to continue.');
 const n=String(b.name||'').trim().replace(/\s+/g,' ').slice(0,40);
 const ru=await q.prepare('SELECT 1 FROM users WHERE ph=?').bind(l.ph).first();if(!n&&!ru)return er('Enter a name.');
 await q.prepare('UPDATE parties SET n=? WHERE id=? AND uid=?').bind(n||null,+b.id,u.id).run();
 await lg(q,'user','party_rename',u.ph,l.ph);await bump(env,'id=?',u.id);return J({ok:1})}

if(p==='/khata/rename'){if(!await throttle(q,'rq:'+u.id,30,36e5))return er('Too many requests. Try again in a while.',429);const ph=ph10(b.phone),f=String(b.from||'').trim().slice(0,30),t=String(b.to||'').trim().replace(/\s+/g,' ').slice(0,30);
 if(ph.length!==10||ph===u.ph||!f||!t)return er('Enter a khata name.');
 const ex=(await q.prepare('SELECT DISTINCT '+KNM+' n FROM entries WHERE '+KPR).bind(u.ph,ph).all()).results.map(r=>r.n);
 if(!ex.includes(f))return er('Khata not found.',404);
 if(ex.some(n=>n.toLowerCase()===t.toLowerCase()&&n.toLowerCase()!==f.toLowerCase()))return er('That khata already exists.');
 const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(ph).first();
 if(!o){await khApply(q,u.ph,ph,f,t);await lg(q,'user','khata_rename',u.ph,ph);await bump(env,'ph IN (?,?)',u.ph,ph);return J({ok:1,direct:1})}   // nobody on the other side to ask
 if(await q.prepare('SELECT 1 FROM blocks WHERE (uid=?1 AND ph=?2) OR (uid=?3 AND ph=?4)').bind(u.id,ph,o.id,u.ph).first())return er('You cannot send a request to this party.');
 await q.prepare('DELETE FROM khren WHERE ((a=?1 AND b=?2) OR (a=?2 AND b=?1)) AND f=?3').bind(u.ph,ph,f).run();   // a new request replaces the waiting one
 await q.prepare('INSERT INTO khren(a,b,f,t,at) VALUES(?,?,?,?,?)').bind(u.ph,ph,f,t,Date.now()).run();
 await lg(q,'user','khata_rename_ask',u.ph,ph);await bump(env,'ph IN (?,?)',u.ph,ph);return J({ok:1})}

if(p==='/khata/rename/act'){const r=await q.prepare('SELECT * FROM khren WHERE id=? AND (a=? OR b=?)').bind(+b.id,u.ph,u.ph).first();if(!r)return er('Request not found.',404);
 const mine=r.a===u.ph,oth=mine?r.b:r.a,drop=()=>q.prepare('DELETE FROM khren WHERE id=?').bind(r.id).run();
 if(await q.prepare('SELECT 1 FROM blocks WHERE (uid=?1 AND ph=?2) OR (ph=?3 AND uid=(SELECT id FROM users WHERE ph=?2))').bind(u.id,oth,u.ph).first())return er('This party is blocked. Unblock to continue.');
 if(b.act==='cancel'&&mine){await drop()}
 else if((b.act==='accept'||b.act==='reject')&&!mine){
  if(b.act==='accept'){const ex=(await q.prepare('SELECT DISTINCT '+KNM+' n FROM entries WHERE '+KPR).bind(u.ph,oth).all()).results.map(x=>x.n);
   if(!ex.includes(r.f)||ex.some(n=>n.toLowerCase()===r.t.toLowerCase()&&n.toLowerCase()!==r.f.toLowerCase())){await drop();await bump(env,'ph IN (?,?)',u.ph,oth);return er('This khata has changed since the request. Ask again.')}
   await khApply(q,u.ph,oth,r.f,r.t)}
  await drop();const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(r.a).first();if(o)await note(env,o.id,b.act==='accept'?'krok':'krno',u.ph,u.name,0,JSON.stringify({f:r.f,t:r.t}))}
 else return er('That action is not allowed.');
 await lg(q,'user','khata_rename_'+b.act,u.ph,oth);await bump(env,'ph IN (?,?)',r.a,r.b);return J({ok:1})}

if(p==='/party/block'){const l=await q.prepare('SELECT ph FROM parties WHERE id=? AND uid=?').bind(+b.id,u.id).first();if(!l)return er('Party not found.',404);
 if(b.on)await q.prepare('INSERT OR IGNORE INTO blocks(uid,ph) VALUES(?,?)').bind(u.id,l.ph).run();else await q.prepare('DELETE FROM blocks WHERE uid=? AND ph=?').bind(u.id,l.ph).run();
 await lg(q,'user',b.on?'block':'unblock',u.ph,l.ph);await bump(env,'ph IN (?,?)',u.ph,l.ph);return J({ok:1})}

if(p==='/pay/request')return requestPayment(env,u,b);

if(p==='/note'){
 const read=b.act==='read';
 if(!read&&b.act!=='clear')return er('Unknown action.');
 const ids=b.ids??(b.id!=null?[b.id]:null);
 if(ids!==null&&(!Array.isArray(ids)||ids.length>100||ids.some(id=>!Number.isSafeInteger(id)||id<=0)))return er('Invalid notification IDs.');
 if(read&&!ids)return er('Refresh the app to mark notifications as read.',409);
 const where=' WHERE uid=?1 AND (?2 IS NULL OR id IN (SELECT value FROM json_each(?2)))'+(read?' AND seen=0':'');
 const [,users]=await q.batch([
  q.prepare((read?'UPDATE notes SET seen=1':'DELETE FROM notes')+where).bind(u.id,ids===null?null:JSON.stringify(ids)),
  q.prepare('UPDATE users SET rev=rev+1 WHERE id=? AND changes()>0 RETURNING id,rev').bind(u.id)]);
 await pingRows(env,users.results);
 return J({ok:1})}

if(p==='/ledger/open'){const a=paise(b.amt);if(!Number.isFinite(a)||Math.abs(a)>=1e11)return er('Enter a valid amount.');const d=/^\d{4}-\d\d-\d\d$/.test(b.date)?b.date:new Date(Date.now()+19800000).toISOString().slice(0,10);
 const saved=await saveAccount([q.prepare('INSERT INTO ledgers(uid,ob,od) VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET ob=excluded.ob,od=excluded.od').bind(u.id,a,d)]);if(saved instanceof Response)return saved;await bump(env,'id=?',u.id);return J({ok:1})}

if(p==='/ledger/link-transfer'){
 // A person must select two specific records. Do not guess even for a unique match.
 const {id,other,amt,date,from,to}=b;
 if(![id,other,amt,from,to].every(Number.isSafeInteger)||id===other||from===to||amt<=0||!calendarDate(date))return er('Choose two matching transfer records.');
 const transfer=crypto.randomUUID();
 const result=await q.prepare(`WITH pair AS MATERIALIZED (
   SELECT id,expense FROM lentries
   WHERE uid=?1 AND cat='Transfer' AND transfer_id IS NULL AND eid IS NULL AND pend=0
    AND amt=?2 AND d=?3 AND ((id=?4 AND dir='o' AND acc=?5) OR (id=?6 AND dir='i' AND acc=?7))
  )
  UPDATE lentries SET transfer_id=?8,cat='Transfer'
  WHERE id IN (SELECT id FROM pair) AND (SELECT COUNT(*) FROM pair)=2 AND (SELECT COUNT(expense) FROM pair)<2
  RETURNING id`).bind(u.id,amt,date,id,from,other,to,transfer).all();
 if(result.results.length!==2)return er('Check both records. Remove one classification if both sides are in Expenses.',409);
 await bump(env,'id=?',u.id);
 return J({ok:1,transfer_id:transfer});
}
const expense=typeof b.expense==='string'?b.expense.trim():'';
if(p==='/ledger/expense'){
 // Compare the previous classification to avoid overwriting another device's change.
 if(b.expense!==null&&(!expense||expense.length>32))return er('Enter a category up to 32 characters.');
 if(!Number.isSafeInteger(b.id)||(!expense&&!b.previous))return er('Select a classified ledger entry.');
 // The existing category column is direction-neutral. Older clients only classify outflows.
 const dir=b.dir==='i'?'i':'o';
 // Only clients predating the confirmation field may use the original posted
 // outflow rule. An explicit false, null or malformed flag is not legacy consent.
 const legacy=!Object.hasOwn(b,'confirmed');
 // Unlinked repayments may have only a description. Require explicit consent
 // for identifiable sensitive card debits even if the client omits the flag.
 let reviewed=null;
 if(legacy&&dir==='o'&&expense&&!b.previous){
  reviewed=await q.prepare(`SELECT l.note,l.cat,l.acc,a.kind FROM lentries l LEFT JOIN laccts a
   ON a.uid=l.uid AND a.id=l.acc WHERE l.uid=? AND l.id=? AND l.dir='o'`).bind(u.id,b.id).first();
  if(!reviewed)return er('Refresh and try again.',409);
  const description=[reviewed.note,reviewed.cat].join(' ').replace(/[^a-z0-9]+/gi,' ');
  if(reviewed.kind!=='c')reviewed=null;
  if(reviewed&&/\b(?:repay(?:ment)?s?|emi|transfer|card (?:bill|payment)|cc (?:bill|payment)|loan payment|pay off)\b/i.test(description))
   return er('Update the app to confirm this classification.',409);
 }
 // Compare and set in one statement so competing devices cannot count both legs.
 const [classification]=await financialBatch(q,u.id,'classify',[q.prepare(`UPDATE lentries SET expense=?1 WHERE uid=?2 AND id=?3
   AND expense IS ?4 AND dir=?5 AND pend=0 AND (?11 IS NULL OR ?11=(SELECT lv FROM users WHERE id=?2))
   AND (expense IS NOT NULL OR
    (?6=1 AND EXISTS(SELECT 1 FROM laccts a WHERE a.uid=lentries.uid AND a.id=lentries.acc AND a.kind='c'))
    OR (?7=1 AND dir='o' AND transfer_id IS NULL AND COALESCE(cat,'')<>'Transfer'
      AND note IS ?8 AND cat IS ?9 AND acc=?10 AND EXISTS(SELECT 1 FROM laccts a WHERE a.uid=lentries.uid AND a.id=lentries.acc AND a.kind='c'))
    OR (transfer_id IS NULL AND COALESCE(cat,'')<>'Transfer'
      AND ((dir='o' AND (acc=0 OR EXISTS(SELECT 1 FROM laccts a WHERE a.uid=lentries.uid AND a.id=lentries.acc AND a.kind IN ('b','l'))))
       OR (dir='i' AND eid IS NULL AND COALESCE(cat,'')='' AND (acc=0 OR EXISTS(
        SELECT 1 FROM laccts a WHERE a.uid=lentries.uid AND a.id=lentries.acc AND a.kind='b'))))))
   AND (?1 IS NULL OR transfer_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM lentries peer WHERE peer.uid=lentries.uid AND peer.transfer_id=lentries.transfer_id
    AND peer.id<>lentries.id AND peer.expense IS NOT NULL))
   RETURNING id`).bind(expense||null,u.id,b.id,b.previous||null,dir,b.confirmed===true?1:0,
    reviewed?1:0,reviewed?.note??null,reviewed?.cat??null,reviewed?.acc??null,b.expectedLv??null)]);
 const changed=classification.results[0];
 if(!changed)return er('Entry changed or ineligible. Refresh and try again.',409);
 await bump(env,'id=?',u.id);return J({ok:1});
}

if(p==='/ledger/add'||p==='/ledger/edit'||p==='/ledger/revise'){
 // Compare the revision captured at sheet open inside the UPDATE. The
 // uncorrelated scalar is evaluated once even when both transfer legs change.
 const versioned=p==='/ledger/revise'||b.expectedLv!==undefined;
 if(versioned&&(!Number.isSafeInteger(b.expectedLv)||b.expectedLv<0))
  return er('Refresh your ledger and reopen the entry.',409);
 // .83 classification forms already supply a row snapshot. The SQL below
 // compares it inside the write. This exception never applies to a pair.
 const prev=b.original;
 const guardedTag=expense&&!b.transfer_id&&typeof prev?.expense==='string'&&prev.expense.length>0
   &&Number.isSafeInteger(prev.amt)&&Number.isSafeInteger(prev.acc)&&calendarDate(prev.d);
 if(p==='/ledger/edit'&&!versioned&&!guardedTag)
  return er('Update the app, refresh your ledger and reopen the entry before editing.',409);
 if(!hasNote(b.note))return er('Enter a note.');
 if(p!=='/ledger/add'&&b.date>todayIST&&!(await q.prepare('SELECT 1 FROM lentries WHERE uid=? AND id=? AND d=?').bind(u.id,+b.id,b.date).first()))return er('Entry date cannot be in the future.');
 const expectedLv=versioned?b.expectedLv:null;
 if(b.expense!==undefined&&(!expense||expense.length>32||!['i','o'].includes(b.dir)||b.cat||b.transfer_id||(!op&&p==='/ledger/add')))return er('Invalid expense or missing save identifier.');
 const amt=paise(b.amt);if(!(amt>0&&amt<1e11))return er('Enter a valid amount.');
 const d=/^\d{4}-\d\d-\d\d$/.test(b.date)?b.date:new Date(Date.now()+19800000).toISOString().slice(0,10),dir=b.dir==='i'?'i':'o',cat=String(b.cat||'').trim().slice(0,20),note=String(b.note||'').trim().slice(0,60),acc=Math.max(0,Math.floor(+b.acc||0)),due=/^\d{4}-\d\d-\d\d$/.test(b.due)?b.due:null;
 if(due&&due<d)return er('Due date cannot be before the entry date.');
 const account=acc?await q.prepare('SELECT kind FROM laccts WHERE id=? AND uid=?').bind(acc,u.id).first():null;
 if(acc&&!account)return er('This account was removed. Pick another.');
 // Existing linked card income can be edited in place. New direct income
 // is still restricted to cash/bank. Only explicit classification links cards.
 const cardEdit=p!=='/ledger/add'&&dir==='i'&&account?.kind==='c';
 const debt=dir==='i'&&acc&&account.kind!=='b'&&!cardEdit;
 if(expense&&debt)return er('Choose cash or a bank account for income.');
 if(p==='/ledger/add'){
  // Check the existing direct-add cap at insert time, not in a separate
  // read. The NOT NULL guard also rolls back the receipt on a full Ledger.
  // Check ownership again inside the receipt batch if another device removed the account.
  const insert=q.prepare(`INSERT INTO lentries(uid,dir,amt,cat,note,d,acc,due,expense)
   VALUES(?1,?2,CASE WHEN ${postingRoom(19999)} THEN ?3 END,?4,?5,?6,CASE WHEN ?7=0 OR EXISTS(SELECT 1 FROM laccts WHERE uid=?1 AND id=?7 AND (?2='o' OR ?9 IS NULL OR kind='b')) THEN ?7 END,?8,?9)`);
  try{return await createLedger(env,u.id,op,digest,[insert.bind(u.id,dir,amt,cat,note,d,acc,due,expense||null)])}
  catch(error){
   if(/NOT NULL constraint failed: lentries.amt/.test(String(error)))return er('Your ledger is full.');
   if(/NOT NULL constraint failed: lentries.acc/.test(String(error)))return er('This account was removed. Refresh and try again.',409);
   throw error
  }
 }
 else if(b.transfer_id){
  // One statement keeps both legs in balance. Only the selected leg changes account or memo.
  const r=await q.prepare(`UPDATE lentries SET amt=?1,d=?2,
    note=CASE WHEN id=?3 THEN ?4 ELSE note END,
    acc=CASE WHEN id=?3 THEN ?5 ELSE acc END,
    due=CASE WHEN id=?3 THEN ?6 ELSE due END,
    dued=CASE WHEN id=?3 AND due IS NOT ?6 THEN 0 ELSE dued END
    WHERE uid=?7 AND transfer_id=?8
     AND (?10 IS NULL OR (SELECT lv FROM users WHERE id=?7)=?10)
     AND (SELECT count(*) FROM lentries WHERE uid=?7 AND transfer_id=?8)=2 AND EXISTS
    (SELECT 1 FROM lentries a JOIN lentries z ON a.uid=z.uid AND a.transfer_id=z.transfer_id
     WHERE a.uid=?7 AND a.transfer_id=?8 AND a.id=?3 AND a.dir=?9 AND z.dir<>a.dir AND z.acc<>?5
       AND (?5=0 OR EXISTS(SELECT 1 FROM laccts WHERE uid=?7 AND id=?5))
       AND (z.due IS NULL OR z.due='' OR z.due>=?2)) RETURNING id`)
    .bind(amt,d,+b.id,note,acc,due,u.id,b.transfer_id,dir,expectedLv).all();
  if(r.results.length!==2)return er('Transfer changed or invalid. Refresh and check both accounts and due dates.',409);
 }
 else{const prior=expense?b.original:null;
  const r=await q.prepare(`UPDATE lentries SET expense=CASE WHEN dir<>? OR ?='Transfer' OR ?=1 OR (?=1 AND acc<>?) THEN NULL ELSE COALESCE(?,expense) END,dir=?,amt=?,cat=?,note=?,d=?,acc=?,due=?,dued=CASE WHEN due IS ? THEN dued ELSE 0 END,pend=0,own=CASE WHEN own=1 OR amt<>? OR d<>? OR dir<>? THEN 1 ELSE 0 END WHERE id=? AND uid=? AND transfer_id IS NULL AND COALESCE(cat,'')<>'Transfer' AND (? IS NULL OR (expense IS NOT NULL AND pend=0 AND dir=? AND (dir='o' OR (eid IS NULL AND COALESCE(cat,'')=''))))
   AND (?=0 OR EXISTS(SELECT 1 FROM laccts WHERE uid=? AND id=? AND (?=0 OR kind='b' OR (kind='c' AND lentries.acc=?))))
   AND (? IS NULL OR (SELECT lv FROM users WHERE id=?)=?)
   AND (? IS NULL OR (expense=? AND amt=? AND acc=? AND d=? AND COALESCE(note,'')=? AND COALESCE(due,'')=?))
   `).bind(dir,cat,debt?1:0,cardEdit?1:0,acc,expense||null,dir,amt,cat,note,d,acc,due,due,amt,d,dir,+b.id,u.id,expense||null,dir,acc,u.id,acc,
    expense&&dir==='i'?1:0,acc,
    expectedLv,u.id,expectedLv,prior?.expense??null,prior?.expense??null,prior?.amt??null,prior?.acc??null,prior?.d??null,prior?.note||'',prior?.due||'').run();if(!(r.meta&&r.meta.changes))return er('Entry or account changed. Refresh and try again.',409)}
 await bump(env,'id=?',u.id);return J({ok:1})}

if(p==='/ledger/transfer'){const amt=paise(b.amt);if(!(amt>0&&amt<1e11))return er('Enter a valid amount.');
 const d=/^\d{4}-\d\d-\d\d$/.test(b.date)?b.date:new Date(Date.now()+19800000).toISOString().slice(0,10),fa=Math.max(0,Math.floor(+b.from||0)),ta=Math.max(0,Math.floor(+b.to||0)),n1=String(b.out||'').trim().slice(0,60),n2=String(b.in||'').trim().slice(0,60);
 if(fa===ta)return er('Pick two different accounts.');
 for(const a of[fa,ta])if(a&&!(await q.prepare('SELECT 1 FROM laccts WHERE id=? AND uid=?').bind(a,u.id).first()))return er('This account was removed. Pick another.');
 // Reserve two slots on the first leg inside the same serialized batch.
 // Recheck inside the batch. A concurrent removal must roll back both legs and the receipt.
 const transfer=crypto.randomUUID(),ins=q.prepare(`INSERT INTO lentries(uid,dir,amt,cat,note,d,acc,due,transfer_id)
  VALUES(?1,?2,CASE WHEN ?2='i' THEN ?3 WHEN ${postingRoom(19998)} THEN ?3 END,'Transfer',?4,?5,CASE WHEN ?6=0 OR EXISTS(SELECT 1 FROM laccts WHERE uid=?1 AND id=?6) THEN ?6 END,NULL,?7)`);
 try{return await createLedger(env,u.id,op,digest,[ins.bind(u.id,'o',amt,n1,d,fa,transfer),ins.bind(u.id,'i',amt,n2,d,ta,transfer)])}
 catch(error){
  if(/NOT NULL constraint failed: lentries.amt/.test(String(error)))return er('Your ledger is full.');
  if(/NOT NULL constraint failed: lentries.acc/.test(String(error)))return er('This account was removed. Refresh before transferring.',409);
  throw error
 }}
if(p==='/ledger/acc'){
 if(b.act==='del'){
  const id=Number(b.id);
  if(!Number.isSafeInteger(id)||id<=0)return er('Account not found.');
  // Guard in the delete itself so even stale clients cannot erase an opening
  // or detach posted, pending, classified or paired rows from their account.
  const removed=await q.prepare(`DELETE FROM laccts WHERE uid=?1 AND id=?2 AND ob=0
    AND NOT EXISTS(SELECT 1 FROM lentries WHERE uid=?1 AND acc=?2)
    AND NOT EXISTS(
     SELECT 1 FROM khbin h
     WHERE (h.a=?3 OR h.b=?3) AND h.at>=?4
      AND NOT EXISTS(SELECT 1 FROM meta WHERE k='khrestored:'||h.id)
      AND CASE WHEN json_valid(h.ent) THEN EXISTS(
       SELECT 1 FROM json_each(h.ent,'$.lentries') j
       WHERE json_extract(j.value,'$.uid')=?1 AND json_extract(j.value,'$.acc')=?2
      ) ELSE 1 END)
    RETURNING id`).bind(u.id,id,u.ph,Date.now()-KBIN).first();
  if(!removed)return er('Account unavailable or has an opening balance or history. Keep it to preserve your records.',409);
  await bump(env,'id=?',u.id);return J({ok:1})}
 if(b.act==='default'||b.act==='undefault'){const id=Math.floor(+b.id),on=b.act==='default';
  if(on&&!(id>0&&await q.prepare('SELECT 1 FROM laccts WHERE id=? AND uid=?').bind(id,u.id).first()))return er('Account not found.');
  const ss=[q.prepare('UPDATE laccts SET isdef=0 WHERE uid=? AND isdef=1').bind(u.id)];if(on)ss.push(q.prepare('UPDATE laccts SET isdef=1 WHERE id=? AND uid=?').bind(id,u.id));
  const saved=await saveAccount(ss);if(saved instanceof Response)return saved;await bump(env,'id=?',u.id);return J({ok:1})}   // one default account per person; none = Cash
 const name=String(b.name||'').trim().slice(0,30),kind=b.kind==='c'?'c':b.kind==='l'?'l':'b',ob=paise(b.amt);
 // Reject malformed and out-of-range values before storing the billing schedule.
 const dayNumber=v=>Number.isInteger(v)?v:typeof v==='string'&&/^\d{1,2}$/.test(v)?Number(v):NaN;
 const bday=kind==='b'?0:dayNumber(b.bday??0),dmode=b.dmode==='date'?'date':'days';
 const dval=bday?dayNumber(b.dval):0;
 if(!Number.isInteger(bday)||bday<0||bday>31||
    (bday&&(b.dmode!=null&&!['days','date'].includes(b.dmode)||
     !Number.isInteger(dval)||dval<(dmode==='date'?1:0)||dval>(dmode==='date'?31:60))))return er('Enter a valid billing schedule.');
 if(!name)return er('Enter a name for this account.');if(!Number.isFinite(ob)||Math.abs(ob)>=1e11)return er('Enter a valid amount.');
 if(b.od!==undefined&&(typeof b.od!=='string'||!calendarDate(b.od)||b.od>todayIST))return er('Enter a valid opening date through today.');
 if(b.act==='add'){if((await q.prepare('SELECT COUNT(*) n FROM laccts WHERE uid=?').bind(u.id).first()).n>=20)return er('You can add up to 20 accounts.');
  const insert=q.prepare('INSERT INTO laccts(uid,name,kind,ob,bday,dmode,dval) VALUES(?,?,?,?,?,?,?)').bind(u.id,name,kind,ob,bday,dmode,dval);
  const saved=await saveAccount(b.od?[insert,q.prepare('INSERT INTO opening_dates(account,od) VALUES(last_insert_rowid(),?)').bind(b.od)]:[insert]);if(saved instanceof Response)return saved}
 else if(b.act==='edit'){
  if(!Number.isSafeInteger(+b.id)||!await q.prepare('SELECT 1 FROM laccts WHERE uid=? AND id=?').bind(u.id,+b.id).first())return er('Account unavailable.',409);
  const update=q.prepare('UPDATE laccts SET name=?,kind=?,ob=?,bday=?,dmode=?,dval=? WHERE id=? AND uid=?').bind(name,kind,ob,bday,dmode,dval,Math.floor(+b.id),u.id);
  const saved=await saveAccount(b.od?[update,q.prepare('INSERT OR REPLACE INTO opening_dates(account,od) SELECT id,? FROM laccts WHERE uid=? AND id=?').bind(b.od,u.id,+b.id)]:[update]);if(saved instanceof Response)return saved;const [r]=saved;if(!(r.meta&&r.meta.changes))return er('Account not found.')}
 else return er('Unknown action.');
 await bump(env,'id=?',u.id);return J({ok:1})}

if(p==='/ledger/assign'){
  if(!Array.isArray(b.ids)||!b.ids.length||!b.ids.every(x=>Number.isSafeInteger(x)&&x>0)||!Number.isSafeInteger(b.acc)||b.acc<0)return er('Invalid selection.');
  const ids=[...new Set(b.ids)],acc=b.acc;
  if(acc>0&&!await q.prepare('SELECT 1 FROM laccts WHERE id=? AND uid=?').bind(acc,u.id).first())return er('Account not found.');
  // One JSON parameter avoids the per-statement bind limit. Count rows directly,
  // excluding side effects of the ledger version triggers.
  const changed=await q.prepare('UPDATE lentries SET acc=?,pend=0 WHERE uid=? AND pend=1 AND id IN (SELECT value FROM json_each(?)) RETURNING id').bind(acc,u.id,JSON.stringify(ids)).all();
  await bump(env,'id=?',u.id);
  return J({ok:1,updated:changed.results.length,requested:ids.length})}
 if(p==='/ledger/del')return removeMaster(env,q,u,b);
if(p==='/khata/delete'){if(!await throttle(q,'rq:'+u.id,30,36e5))return er('Too many requests. Try again in a while.',429);const ph=ph10(b.phone),k=String(b.khata||'').trim().slice(0,30);
 if(ph.length!==10||ph===u.ph||!k)return er('Choose a khata.');
 const ex=(await q.prepare('SELECT DISTINCT '+KNM+' n FROM entries WHERE '+KPR).bind(u.ph,ph).all()).results.map(r=>r.n);
 if(!ex.includes(k))return er('Khata not found.',404);
 const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(ph).first();
 const oc=o?await q.prepare('SELECT c.cut FROM cuts c JOIN users y ON y.id=c.uid WHERE y.ph=?1 AND c.ph=?2 AND NOT EXISTS(SELECT 1 FROM parties z WHERE z.uid=y.id AND z.ph=?2)').bind(ph,u.ph).first():null;
 if(oc||!o){
  const result=await khPurge(q,u,ph,k,oc?{cut:oc.cut}:{});
  if(result instanceof Response)return result;
  await pingRows(env,result);await lg(q,'user','khata_delete',u.ph,ph);return J({ok:1,direct:1})}
 if(await q.prepare('SELECT 1 FROM blocks WHERE (uid=?1 AND ph=?2) OR (uid=?3 AND ph=?4)').bind(u.id,ph,o.id,u.ph).first())return er('You cannot send a request to this party.');
 await q.prepare('DELETE FROM khdel WHERE ((a=?1 AND b=?2) OR (a=?2 AND b=?1)) AND k=?3').bind(u.ph,ph,k).run();   // a new request replaces the waiting one
 await q.prepare('INSERT INTO khdel(a,b,k,at) VALUES(?,?,?,?)').bind(u.ph,ph,k,Date.now()).run();
 await lg(q,'user','khata_delete_ask',u.ph,ph);await bump(env,'ph IN (?,?)',u.ph,ph);return J({ok:1})}

if(p==='/khata/delete/act'){const r=await q.prepare('SELECT * FROM khdel WHERE id=? AND (a=? OR b=?)').bind(+b.id,u.ph,u.ph).first();if(!r)return er('Request not found.',404);
 const mine=r.a===u.ph,oth=mine?r.b:r.a,drop=()=>q.prepare('DELETE FROM khdel WHERE id=?').bind(r.id).run();
 if(await q.prepare('SELECT 1 FROM blocks WHERE (uid=?1 AND ph=?2) OR (ph=?3 AND uid=(SELECT id FROM users WHERE ph=?2))').bind(u.id,oth,u.ph).first())return er('This party is blocked. Unblock to continue.');
 if(b.act==='cancel'&&mine){await drop()}
 else if((b.act==='accept'||b.act==='reject')&&!mine){
  if(b.act==='accept'){
   const result=await khPurge(q,u,oth,r.k,{request:r.id});
   if(result instanceof Response)return result;
   await pingRows(env,result);
  }else await drop();
  const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(r.a).first();if(o)await note(env,o.id,b.act==='accept'?'kdok':'kdno',u.ph,u.name,0,JSON.stringify({k:r.k}))}
 else return er('That action is not allowed.');
 await lg(q,'user','khata_delete_'+b.act,u.ph,oth);if(b.act!=='accept')await bump(env,'ph IN (?,?)',r.a,r.b);return J({ok:1})}

if(p==='/old/share'){if(!await throttle(q,'rq:'+u.id,30,36e5))return er('Too many requests. Try again in a while.',429);const l=await q.prepare('SELECT ph FROM parties WHERE id=? AND uid=?').bind(+b.id,u.id).first();if(!l)return er('Party not found.',404);
 const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(l.ph).first();if(!o)return er('This party is not on Bright Khata yet, so there is nobody to share with.');
 if(await q.prepare('SELECT 1 FROM blocks WHERE (uid=?1 AND ph=?2) OR (uid=?3 AND ph=?4)').bind(u.id,l.ph,o.id,u.ph).first())return er('You cannot share with this party.');
 const n=await q.prepare('SELECT COUNT(*) n '+SHQ).bind(l.ph,u.ph,u.id,o.id).first();   // only what they do not have
 if(!n||!n.n)return er('Nothing to share. They already have everything you have.');
 await q.prepare('DELETE FROM oldreq WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)').bind(u.ph,l.ph).run();
 await q.prepare('INSERT INTO oldreq(a,b,at) VALUES(?,?,?)').bind(l.ph,u.ph,Date.now()).run();   // a = receives, b = shares
 await lg(q,'user','old_share',u.ph,l.ph);await bump(env,'ph IN (?,?)',u.ph,l.ph);return J({ok:1})}

const sharedTotals="SELECT COUNT(*) n,COALESCE(SUM(CASE WHEN (e.a=?1 AND e.dir='g') OR (e.b=?1 AND e.dir='r') THEN e.amt ELSE -e.amt END),0) change "+SHQ;
if(p==='/old/preview'){
 const r=await q.prepare('SELECT o.b,s.id sender FROM oldreq o JOIN users s ON s.ph=o.b WHERE o.id=? AND o.a=?').bind(+b.id,u.ph).first();
 if(!r)return er('Request no longer available.',409);
 const result=await q.prepare(sharedTotals).bind(u.ph,r.b,r.sender,u.id).first();
 return J({...result,rev:u.rev});
}
if(p==='/old/act'){
 const r=await q.prepare('SELECT * FROM oldreq WHERE id=? AND (a=? OR b=?)').bind(+b.id,u.ph,u.ph).first();
 if(!r)return er('Request not found.',404);
 const mine=r.b===u.ph,oth=mine?r.a:r.b,accept=b.act==='accept';
 if(mine?b.act!=='cancel':!accept&&b.act!=='reject')return er('That action is not allowed.');
 const su=await q.prepare('SELECT id FROM users WHERE ph=?').bind(r.b).first();
 const changed=()=>er('Shared history changed. Refresh and confirm again.',409);
 if(accept){
  if(!su)return changed();
  const args=[u.ph,r.b,su.id,u.id];
  const totals=await q.prepare(sharedTotals).bind(...args).first();
  if(!totals.n||b.impact&&(b.impact.n!==totals.n||b.impact.change!==totals.change))return changed();
  // Only the winning request can restore visible shared entries. This
  // snapshot never includes private classifications or account balances.
  const key='share:'+crypto.randomUUID();
  const [claim]=await q.batch([
   q.prepare('INSERT INTO meta(k,v) SELECT ?5,1 FROM ('+sharedTotals+') WHERE n=?6 AND change=?7 AND EXISTS(SELECT 1 FROM users WHERE id=?4 AND rev=?8 AND lv=?9) AND EXISTS(SELECT 1 FROM oldreq WHERE id=?10 AND a=?1 AND b=?2) AND EXISTS(SELECT 1 FROM users WHERE id=?3 AND ph=?2) RETURNING k').bind(...args,key,totals.n,totals.change,u.rev,u.lv,r.id),
   q.prepare('INSERT OR IGNORE INTO cutx(uid,eid) SELECT ?4,e.id '+SHQ+' AND EXISTS(SELECT 1 FROM meta WHERE k=?5)').bind(...args,key),
   q.prepare('INSERT OR IGNORE INTO parties(uid,ph) SELECT ?,? WHERE EXISTS(SELECT 1 FROM meta WHERE k=?)').bind(u.id,r.b,key),
   q.prepare('DELETE FROM oldreq WHERE id=? AND EXISTS(SELECT 1 FROM meta WHERE k=?)').bind(r.id,key),
   q.prepare('DELETE FROM meta WHERE k=?').bind(key)]);
  if(!claim.results.length)return changed();
 }else if(!await q.prepare('DELETE FROM oldreq WHERE id=? AND a=? AND b=? RETURNING id').bind(r.id,r.a,r.b).first())return changed();
 if(!mine&&su)await note(env,su.id,accept?'orok':'orno',u.ph,u.name,0);
 await lg(q,'user','old_'+b.act,u.ph,oth);await bump(env,'ph IN (?,?)',r.a,r.b);return J({ok:1})}

if(p==='/party/read'){
 if(!await hasPartyReads(q))return er('Read tracking unavailable.',503);
 const ids=b.ids;
 if(!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(id=>!Number.isSafeInteger(id)||id<=0))
  return er('Invalid transaction IDs.');
 if(b.owner!==await readOwner(u))return er('Refresh this account.',409);
 // Only visible incoming rows for this authenticated recipient. No client supplied user ID.
 // Bump the revision before inserting, in the same batch, only if new receipts exist.
 const eligible=`SELECT e.id FROM json_each(?1) i JOIN entries e ON e.id=i.value
   JOIN parties p ON p.uid=?2 AND p.ph=e.a
   LEFT JOIN cuts c ON c.uid=p.uid AND c.ph=p.ph
   WHERE e.b=?3 AND e.a<>?3 AND (e.id>COALESCE(c.cut,0)
    OR EXISTS(SELECT 1 FROM cutx WHERE uid=?2 AND eid=e.id))
   AND NOT EXISTS(SELECT 1 FROM party_reads WHERE uid=?2 AND eid=e.id)`;
 const args=[JSON.stringify(ids),u.id,u.ph];
 const [changed]=await q.batch([
  q.prepare('UPDATE users SET rev=rev+1 WHERE id=?2 AND EXISTS('+eligible+') RETURNING id,rev').bind(...args),
  q.prepare('INSERT OR IGNORE INTO party_reads(uid,eid) SELECT ?2,id FROM ('+eligible+')').bind(...args)
 ]);
 if(changed.results.length)await pingRows(env,changed.results);
 return J({ok:1});
}
if(p==='/ledger/query'||p==='/ledger/export')return scopedLedger(q,u,b,p==='/ledger/export');
if(p==='/ledger/categories'){
 if(b.scope!==await readOwner(u)||!Number.isSafeInteger(b.before)||b.before<=0)return er('Invalid category cursor.',409);
 const [check,categories]=await q.batch([
  q.prepare('SELECT lv,(SELECT COALESCE(MAX(seq),0) FROM ledger_changes WHERE uid=?1) cursor FROM users WHERE id=?1').bind(u.id),
  q.prepare("SELECT MAX(id) id,dir,expense FROM lentries WHERE uid=? AND pend=0 AND expense<>'' GROUP BY dir,expense HAVING MAX(id)<? ORDER BY MAX(id) DESC LIMIT 50").bind(u.id,b.before)
 ]);
 const v=check.results[0];
 if(!v||b.lv!==v.lv||b.cursor!==v.cursor)return er('Ledger changed. Refresh before continuing.',409);
 return J({categories:categories.results});
}
if(p==='/ledger/page'){
 const after=b.after;
 if(!Number.isSafeInteger(b.lv)||!Number.isSafeInteger(b.cursor)||
    after!=null&&(typeof after.d!=='string'||after.d.length>32||!Number.isSafeInteger(after.id)||after.id<1))return er('Invalid cursor.');
 if(b.scope!==await readOwner(u))return er('Refresh this account.',409);
 const [check,rows]=await q.batch([
  q.prepare('SELECT lv,(SELECT COALESCE(MAX(seq),0) FROM ledger_changes WHERE uid=?1) cursor FROM users WHERE id=?1').bind(u.id),
  ledgerPage(q,u.id,after,b.classified===true)
 ]);
 const v=check.results[0];
 if(!v||b.lv!==v.lv||b.cursor!==v.cursor)return er('Ledger changed. Refresh before continuing.',409);
 return J({lv:v.lv,cursor:v.cursor,rows:rows.results});
}
if(p==='/sync'){dueBg(env,q,u);   // due / bill / ledger reminders are checked after the reply, so they never slow the sync down
 const owner=b.trackReads&&await hasPartyReads(q)?await readOwner(u):undefined;
 const hasCursor=owner&&owner===b.owner&&Number.isSafeInteger(b.readSeq)&&b.readSeq>=0;
 if(b.rev===u.rev&&(!owner||hasCursor)&&!b.needOwner)return J({same:1,rev:u.rev});
 // Full snapshots remain the default for cached clients. Read the change
 // window and the affected rows in the same database snapshot.
 const cursors=b.ledgerChanges===1;
 const paging=b.pageSize===50&&cursors&&b.pendingRecovery===1;
 if(paging&&(b.needOwner||!LVOK||b.lv!==u.lv))await ensureRollup(q,u.id);
 // All lentries mutations advance this owner-specific cursor. Metadata-only
 // revisions can reuse the prior snapshot, including previously downloaded pages.
 let reuse=false;
 if(paging&&!b.needOwner&&b.reuseRows&&Number.isSafeInteger(b.lv)&&b.lv<u.lv&&
    Number.isSafeInteger(b.cursor)&&b.cursor>0&&b.reuseRows===await readOwner(u)){
  reuse=b.cursor===(await q.prepare('SELECT MAX(seq) seq FROM ledger_changes WHERE uid=?').bind(u.id).first()).seq;
 }
 let partial=!paging&&!b.needOwner&&cursors&&Number.isSafeInteger(b.cursor)&&b.cursor>=0&&Number.isSafeInteger(b.lv)&&b.lv<u.lv;
 // Avoid shipping a partial tail when a client fell outside the retained window.
 // Concurrent writes can still expire the cursor during the batch. Client rechecks sequence.
 if(partial){
  const {seq}=await q.prepare('SELECT COALESCE(MAX(seq),0) seq FROM ledger_changes WHERE uid=?').bind(u.id).first();
  if(b.cursor>seq||seq-b.cursor>512)partial=false;
 }
 const dl=DOK&&Number.isInteger(b.cs)&&b.vv===u.vv,cs=dl?b.cs:0,sk=!b.needOwner&&LVOK&&b.lv!==undefined&&b.lv===u.lv,P=x=>q.prepare(x),S1=()=>q.prepare('SELECT 1'),RS=await q.batch([   // one round trip to the database; the ledger queries are skipped when the app already has the newest ledger
  owner?P('SELECT seq,eid FROM party_reads WHERE uid=? AND seq>? ORDER BY seq').bind(u.id,dl&&hasCursor?b.readSeq:0):S1(),
  P('INSERT OR IGNORE INTO parties(uid,ph) SELECT ?1,e.o FROM (SELECT CASE WHEN a=?2 THEN b ELSE a END o,id FROM entries WHERE '+(dl?'id IN (SELECT eid FROM chg WHERE (a=?2 OR b=?2) AND seq>'+(+cs)+') AND ':'')+'(a=?2 OR b=?2)) e LEFT JOIN cuts c ON c.uid=?1 AND c.ph=e.o WHERE e.id>COALESCE(c.cut,0) OR e.id IN (SELECT eid FROM cutx WHERE uid=?1) GROUP BY e.o').bind(u.id,u.ph),
  P('SELECT p.id,p.ph,p.n,x.name rn,CASE WHEN EXISTS(SELECT 1 FROM parties WHERE uid=x.id AND ph=?2) AND NOT EXISTS(SELECT 1 FROM upi_hidden WHERE uid=x.id AND peer=?2) THEN x.upi END u,EXISTS(SELECT 1 FROM upi_hidden WHERE uid=?1 AND peer=p.ph) hideUpi,(SELECT COUNT(*) FROM blocks k WHERE k.uid=p.uid AND k.ph=p.ph) bl,(SELECT COUNT(*) FROM blocks k JOIN users y ON y.id=k.uid WHERE y.ph=p.ph AND k.ph=?2) bb,(SELECT MAX(c.cut) FROM cuts c JOIN users y ON y.id=c.uid WHERE y.ph=p.ph AND c.ph=?2) pc FROM parties p LEFT JOIN users x ON x.ph=p.ph WHERE p.uid=?1').bind(u.id,u.ph),
  P("SELECT e.*,CASE WHEN e.st='p' OR e.del IS NOT NULL OR e.ereq IS NOT NULL THEN CAST((SELECT v FROM meta WHERE k='pe:'||e.id) AS INTEGER) END requestAt FROM "+(dl?'chg g CROSS JOIN entries e ON e.id=g.eid AND (g.a=?1 OR g.b=?1) AND g.seq>'+(+cs):'entries e')+' LEFT JOIN cuts c ON c.uid=?2 AND c.ph=(CASE WHEN e.a=?1 THEN e.b ELSE e.a END) WHERE (e.a=?1 OR e.b=?1) AND (e.id>COALESCE(c.cut,0) OR e.id IN (SELECT eid FROM cutx WHERE uid=?2)) ORDER BY e.id').bind(u.ph,u.id),
  P('SELECT id,kind,ph,name,amt,at,seen,info FROM notes WHERE uid=? ORDER BY id DESC LIMIT 100').bind(u.id),
  sk?S1():P('SELECT ob,od FROM ledgers WHERE uid=?').bind(u.id),
  sk||reuse?S1():paging?ledgerPage(q,u.id,null,false):P('SELECT id,dir,amt,cat,note,d,acc,due,eid,pend,transfer_id,expense'+(b.pendingRecovery===1?',own':'')+' FROM lentries WHERE uid=?'+(partial?' AND id IN (SELECT lid FROM ledger_changes WHERE uid=? AND seq>?)':'')+' ORDER BY id').bind(...(partial?[u.id,u.id,b.cursor]:[u.id])),
  sk?S1():P('SELECT id,name,kind,ob,bday,dmode,dval,isdef,(SELECT od FROM opening_dates WHERE account=laccts.id) od FROM laccts WHERE uid=? ORDER BY id').bind(u.id),
  P('SELECT id,a,b,f,t,at FROM khren WHERE a=?1 OR b=?1').bind(u.ph),
  P('SELECT id,a,b,k,at FROM khdel WHERE a=?1 OR b=?1').bind(u.ph),
  P('SELECT o.id,o.a,o.b,o.at,x.name xn FROM oldreq o LEFT JOIN users x ON x.ph=CASE WHEN o.a=?1 THEN o.b ELSE o.a END WHERE o.a=?1 OR o.b=?1').bind(u.ph),
  P('SELECT cx.eid FROM cutx cx JOIN entries e ON e.id=cx.eid WHERE (e.a=?1 OR e.b=?1) AND cx.uid<>?2').bind(u.ph,u.id),
  DOK?P('SELECT COALESCE(MAX(seq),0) m FROM chg').bind():S1(),
  dl?P('SELECT eid FROM chg WHERE (a=?1 OR b=?1) AND seq>?2').bind(u.ph,cs):S1(),
  cursors&&!sk?P('SELECT COALESCE(MAX(seq),0) cursor FROM ledger_changes WHERE uid=?').bind(u.id):S1(),
  partial?P('SELECT seq,lid FROM ledger_changes WHERE uid=? AND seq>? ORDER BY seq').bind(u.id,b.cursor):S1(),
  partial?P('SELECT COALESCE((SELECT SUM(size) FROM ledger_rollup WHERE uid=?1),(SELECT COUNT(*) FROM lentries WHERE uid=?1)) n').bind(u.id):S1(),
  paging&&!sk&&!reuse?pageTotals(q,u.id):S1(),
  paging?P('SELECT lv,rev FROM users WHERE id=?').bind(u.id):S1()]),   // entries I shared back: the other side can see them, so a delete needs their OK
 L=RS[2].results,E=RS[3].results,N=RS[4].results,lg=RS[5].results[0],LR=RS[6].results,AC=RS[7].results,m={};L.forEach(l=>m[l.ph]=l.id);
 if(paging&&(RS[18].results[0]?.lv!==u.lv||RS[18].results[0]?.rev!==u.rev))return er('Ledger changed. Refresh and try again.',409);
 if(reuse&&RS[14].results[0]?.cursor!==b.cursor)return er('Ledger changed. Refresh and try again.',409);
 const totals=paging&&!sk&&!reuse?RS[17].results:undefined;
 const pages=totals&&totals.reduce((n,a)=>n+a.size,0)>LR.length?totals:undefined;
 const consent={kds:RS[9].results.map(r=>{const me=r.a===u.ph;return{id:r.id,at:r.at,link:m[me?r.b:r.a],k:r.k,mine:me}}),ors:RS[10].results.map(r=>{const me=r.b===u.ph,o=me?r.a:r.b;return{id:r.id,at:r.at,ph:o,name:r.xn||'',link:m[o]||0,mine:me}}),sx:RS[11].results.map(r=>r.eid),krs:RS[8].results.map(r=>{const me=r.a===u.ph;return{id:r.id,at:r.at,link:m[me?r.b:r.a],f:r.f,t:r.t,mine:me}})};
 const consentPart=typeof b.consentHash==='string'&&b.consentHash===await th(JSON.stringify(Object.values(consent)))?{consentSame:true}:consent;
 const linksSame=typeof b.linkHash==='string'&&b.linkHash===await th(JSON.stringify(L));
 const notesSame=typeof b.notesHash==='string'&&b.notesHash===await th(JSON.stringify(N));
 const reads=owner?RS[0].results:[];
 return J({ledgerMaster:1,accountReceipts:1,ledgerQuery:1,pendingOwner:b.pendingRecovery===1?owner||await readOwner(u):undefined,controls:1,cursor:RS[14].results[0]?.cursor,patch:partial?{base:b.cursor,changes:RS[15].results,count:RS[16].results[0].n}:undefined,owner,readIds:owner?reads.map(r=>r.eid):undefined,
  readSeq:owner?(reads.at(-1)?.seq??(dl&&hasCursor?b.readSeq:0)):undefined,scopedPay:true,expenses:true,income:true,receipts:true,rev:u.rev,lv:u.lv,cs:DOK?RS[12].results[0].m:undefined,vv:u.vv,delta:dl?1:undefined,gone:dl?RS[13].results.map(r=>r.eid):undefined,notes:notesSame?undefined:N,notesSame:notesSame||undefined,ledger:sk?undefined:{set:(lg||AC.length)?1:0,open:lg?lg.ob:0,od:lg&&lg.od||'',rows:reuse?undefined:LR,reuseRows:reuse||undefined,accts:AC,pages},me:{name:u.name,phone:u.ph,upi:u.upi||'',tfa:u.tfon?1:0,gem:u.gem||'',go:u.gonly?1:0},links:linksSame?undefined:L,linksSame:linksSame||undefined,...consentPart,entries:E.map(e=>{const me=e.a===u.ph;return{id:e.id,at:e.requestAt||undefined,link:m[me?e.b:e.a],st:e.st,dir:me?e.dir:e.dir==='g'?'r':'g',amt:e.amt,note:e.note,d:e.d,kh:e.kh||'',due:e.due||'',mine:me,del:e.del?(e.del===u.ph?'me':'them'):null,er:(()=>{try{const r=e.ereq&&JSON.parse(e.ereq);return r?{amt:r.amt,d:r.d,note:r.note||'',due:r.due||'',me:r.by===u.ph}:null}catch(x){return null}})()}})})}

if(p==='/party'){if(!await throttle(q,'pt:'+u.id,100,36e5))return er('Too many requests. Try again in a while.',429);const ph=ph10(b.phone);if(ph.length!==10||ph===u.ph)return er('Enter a valid 10-digit mobile.');
 
 await q.prepare('INSERT INTO parties(uid,ph,n) VALUES(?,?,?) ON CONFLICT(uid,ph) DO UPDATE SET n=excluded.n').bind(u.id,ph,String(b.name||'').trim().slice(0,40)).run();
 const r=await q.prepare('SELECT id FROM parties WHERE uid=? AND ph=?').bind(u.id,ph).first();await lg(q,'user','party_add',u.ph,ph);await bump(env,'id=?',u.id);return J({id:r.id})}

const ledgerCopy=p==='/entry/copy',partyCopy=p==='/entry/party-copy';
if(partyCopy&&(!op||!Number.isSafeInteger(b.sourceId)||b.sourceId<1||b.lacc!==undefined||!['g','r'].includes(b.dir)))
 return er('Refresh and reopen the original Khata entry.',409);
if(p==='/entry'||ledgerCopy||partyCopy){const ph=ph10(b.phone),amt=paise(b.amt),due=/^\d{4}-\d\d-\d\d$/.test(b.due)?b.due:null;if(ph.length!==10||ph===u.ph)return er('Invalid party.');if(!(amt>0&&amt<1e11))return er('Enter a valid amount.');
 const d=/^\d{4}-\d\d-\d\d$/.test(b.date)?b.date:new Date(Date.now()+19800000).toISOString().slice(0,10);
 if(due&&due<d)return er('Due date cannot be before the entry date.');
 const lacc=b.lacc===undefined?-1:b.lacc;
 if(ledgerCopy&&(!Number.isSafeInteger(b.sourceId)||b.sourceId<=0||b.lacc!==undefined))
  return er('Reopen the original Ledger transaction.',409);
 if(b.lacc!==undefined&&(!Number.isSafeInteger(lacc)||lacc<0))return er('Select a valid ledger account.');
 // trip 1: rate limit + blocked check + the Ledger account (and its card rules), all together
 const R1=await q.batch([thrStmt(q,'en:'+u.id,200,36e5),
  q.prepare('SELECT uid FROM blocks WHERE (uid=?1 AND ph=?2) OR (ph=?3 AND uid=(SELECT id FROM users WHERE ph=?2))').bind(u.id,ph,u.ph),
  lacc>0?q.prepare('SELECT kind,bday,dmode,dval FROM laccts WHERE id=? AND uid=?').bind(lacc,u.id):q.prepare('SELECT 1 WHERE 0'),thrStmt(q,'enp:'+u.id+':'+ph,60,36e5)]);
 if(!thrOk(R1[0],200)||!thrOk(R1[3],60))return er('Too many entries. Try again in a while.',429);
 const bk=R1[1].results[0];if(bk)return er(bk.uid===u.id?'You blocked this party. Unblock to add entries.':'You cannot add entries for this party.');
 const ca=lacc>0?R1[2].results[0]:null;if(lacc>0&&!ca)return er('Account unavailable. Refresh and select an account again.',409);
 let due2=due;if(!due2&&b.dir!=='r'&&lacc>0)due2=dueFrom(ca,d);   // given from a credit card: due = the card's billing cycle
 // trip 2: party + khata entry + my Ledger row + refresh signal, saved together or not at all
 const st=[q.prepare('INSERT INTO parties(uid,ph,n) VALUES(?,?,?) ON CONFLICT(uid,ph) DO NOTHING').bind(u.id,ph,String(b.name||'').slice(0,40)||null),
  q.prepare("INSERT INTO entries(a,b,amt,dir,note,d,st,kh,due) VALUES(?,?,?,?,?,?,'a',?,?)").bind(u.ph,ph,amt,b.dir==='r'?'r':'g',String(b.note||'').slice(0,60),d,String(b.kh||'').trim().replace(/\s+/g,' ').slice(0,30)||null,due2||null)];
 // Intentional party copies are repeatable with a fresh operation ID.
 // Compare the source in the insert itself. NULL aborts the whole receipt
 // batch on a stale, unrelated or unavailable source.
 if(partyCopy)st[1]=q.prepare(`INSERT INTO entries(a,b,amt,dir,note,d,st,kh,due)
  VALUES(CASE WHEN EXISTS(SELECT 1 FROM entries e WHERE e.id=?8
   AND ?1 IN(e.a,e.b) AND ?2 NOT IN(e.a,e.b)
   AND e.amt=?3 AND e.d=?6 AND COALESCE(e.note,'')=?5
   AND COALESCE(e.kh,'')=?7 AND COALESCE(e.due,'')=?9
   AND CASE WHEN e.a=?1 THEN e.dir=?4 ELSE e.dir<>?4 END
  ) THEN ?1 END,?2,?3,?4,?5,?6,'a',NULLIF(?7,''),NULLIF(?9,''))`)
  .bind(u.ph,ph,amt,b.dir,String(b.note||''),d,String(b.kh||''),b.sourceId,due||'');
 if(lacc>=0)st.push(q.prepare('INSERT INTO lentries(uid,dir,amt,cat,note,d,acc,due,eid) VALUES(?1,?2,?3,?4,?5,?6,CASE WHEN ?7=0 OR EXISTS(SELECT 1 FROM laccts WHERE uid=?1 AND id=?7) THEN ?7 END,NULL,last_insert_rowid())').bind(u.id,b.dir==='r'?'i':'o',amt,'',String(b.lnote||b.note||'').trim().slice(0,60),d,lacc));
 st.push(q.prepare("INSERT INTO lentries(uid,dir,amt,cat,note,d,acc,due,eid,pend) SELECT y.id,?1,?2,'',?3,?4,COALESCE((SELECT id FROM laccts WHERE uid=y.id AND isdef=1),0),NULL,(SELECT MAX(id) FROM entries WHERE a=?5 AND b=?6),CASE WHEN EXISTS(SELECT 1 FROM laccts WHERE uid=y.id AND isdef=1) THEN 0 ELSE 1 END FROM users y WHERE y.ph=?6").bind(b.dir==='r'?'o':'i',amt,((u.name||u.ph)+(String(b.note||'').trim()?' · '+String(b.note||'').trim():'')).slice(0,60),d,u.ph,ph));   // the other person's Ledger gets its own linked row, silently: their default account, or 'waiting for an account' (pend=1) if they have none

 // Ordinary entries use the existing party badge. Preserve their durable
 // push without adding Bell history or replaying restored entries.
 if(env.VAPID_PUBLIC&&env.VAPID_PRIVATE)st.push(q.prepare(`INSERT OR IGNORE INTO meta(k,v)
  SELECT 'pq:t:'||e.id||':'||s.id,json_object('sid',s.id,'uid',s.uid,'registered',s.at,
   'created',?1,'next',0,'ref','t:'||e.id)
  FROM push_subs s JOIN users u ON u.id=s.uid JOIN entries e ON e.id=(SELECT MAX(id) FROM entries)
  WHERE u.ph=?2 AND e.b=u.ph AND e.a=?3`).bind(Date.now(),ph,u.ph));
 st.push(q.prepare('UPDATE users SET rev=rev+1 WHERE ph IN (?,?) RETURNING id,rev').bind(u.ph,ph));
 let R2;
 try{
  if(ledgerCopy){
   // Colon is reserved from client operation IDs. One copy per owner and
   // Ledger row, independent of retries, target changes and app restarts.
   const receipt=q.prepare(`INSERT INTO receipts(uid,op,digest)
    VALUES(?1,?2,CASE WHEN EXISTS(SELECT 1 FROM lentries
     WHERE id=?3 AND uid=?1 AND pend=0) THEN ?4 END)`)
    .bind(u.id,'copy:'+b.sourceId,b.sourceId,await th(raw));
   const copied=await createOnce(q,u.id,op,digest,[receipt,...st]);
   if(copied instanceof Response)return copied;
   R2=copied.slice(1);
  }else R2=await createOnce(q,u.id,op,digest,st)
 }
 catch(error){
  if(partyCopy&&/NOT NULL constraint failed: entries.a/i.test(String(error)))
   return er('Source changed. Refresh and reopen the original entry.',409);
  if(ledgerCopy&&/constraint failed: receipts/i.test(String(error)))
   return er('Already copied or source unavailable. Refresh and check Khata.',409);
  if(/NOT NULL constraint failed: lentries.acc/.test(String(error)))return er('Account unavailable. Refresh and select an account again.',409);
  throw error
 }
 if(R2 instanceof Response)return R2;await lg(q,'user','entry',u.ph,ph);const rr=R2[R2.length-1].results,eid=R2[1]?.meta?.last_row_id,rx=env.INLINE_OFF!=='1'&&eid?rr.find(x=>x.id!==u.id):null;   // the other side gets the new entry itself over the live connection, so its app does not need /sync (set INLINE_OFF=1 to turn this off)
 await pingRows(env,rr,rx?{id:rx.id,e:{id:eid,f:u.ph,dir:b.dir==='r'?'r':'g',amt,note:String(b.note||'').slice(0,60),d,kh:String(b.kh||'').trim().replace(/\s+/g,' ').slice(0,30),due:due2||''}}:null);


 return J({ok:1})}
if(p==='/entry/edit'){const e=await q.prepare(EQ).bind(+b.id,u.ph,u.id).first();if(!e)return er('Entry not found.',404);
 if(b.date>todayIST&&b.date!==e.d)return er('Entry date cannot be in the future.');if(e.st!=='a')return er('This entry cannot be edited.');if(e.del)return er('A delete request is pending on this entry. Settle it first.');if(e.ereq)return er('An edit request is already pending on this entry. Settle it first.');
 const DR=/^\d{4}-\d\d-\d\d$/,amt=paise(b.amt),d=DR.test(b.date)?b.date:e.d,due=DR.test(b.due)?b.due:null,nt=String(b.note||'').trim().slice(0,60),oth=e.a===u.ph?e.b:e.a;
 if(!(amt>0&&amt<1e11))return er('Enter a valid amount.');if(due&&due<d)return er('Due date cannot be before the entry date.');
 if(e._bk)return er('You cannot edit entries for this party.');
 const original=b.original,conflict=()=>er('This entry changed. Refresh and review the latest values before editing.',409);
 if(!original||original.amt!==e.amt||original.d!==e.d||original.note!==(e.note||'')||original.due!==(e.due||'')||original.kh!==(e.kh||''))return conflict();
 const ch=[];if(amt!==e.amt)ch.push(['amt',e.amt,amt]);if(nt!==(e.note||''))ch.push(['note',e.note||'',nt]);if(d!==e.d)ch.push(['d',e.d,d]);if(due!==(e.due||null))ch.push(['due',e.due||null,due]);
 if(!ch.length)return J({ok:1,same:1});
 // Compare the form snapshot again inside the batch. SQLite changes()
 // reports the immediately preceding statement, excluding trigger writes.
 const w=[q.prepare('INSERT INTO edit_actor(eid,actor) VALUES(?,?)').bind(e.id,u.id),q.prepare(`UPDATE entries SET amt=?,note=?,d=?,due=? WHERE id=?
  AND st='a' AND del IS NULL AND ereq IS NULL AND amt=? AND d=?
  AND note IS ? AND due IS ? AND kh IS ? RETURNING id`).bind(amt,nt,d,due,e.id,e.amt,e.d,e.note,e.due,e.kh),
  lf(q,e.id,amt,d,nt,true),q.prepare('DELETE FROM edit_actor WHERE eid=?').bind(e.id)];
 if(ch.some(c=>c[0]==='due'))w.push(q.prepare('DELETE FROM dues WHERE eid=? AND EXISTS(SELECT 1 FROM entries WHERE id=? AND due IS ?)').bind(e.id,e.id,due));
 w.push(revQ(q,e.a,e.b));const W=await q.batch(w);
 if(!W[1].results.length)return conflict();
 const rr=W[W.length-1].results,ry=env.INLINE_OFF!=='1'?rr.find(y=>y.id!==u.id):null;await pingRows(env,rr,ry?{id:ry.id,e:{t:'u',id:e.id,f:u.ph,amt,note:nt,d,due:due||''}}:null);   // the other side sees the edited entry at once
 if(e._oid)await bg(note(env,e._oid,'edit',u.ph,u.name,amt,JSON.stringify(ch)));   // inform the other side after the reply
 await lg(q,'user','entry_edit',u.ph,oth);return J({ok:1})}

if(p==='/entry/khata'){const e=await q.prepare(EQ).bind(+b.id,u.ph,u.id).first();if(!e)return er('Entry not found.',404);
 const oth=e.a===u.ph?e.b:e.a;
 if((e.d>todayIST||!hasNote(e.note)))return er('Check the source date and add a note before copying.');
 if(e.st!=='a')return er('This entry cannot be copied.');
 let t=String(b.kh||'').trim().replace(/\s+/g,' ').slice(0,30);if(!t)return er('Enter a khata name.');
 if(e._bk)return er('You cannot change entries for this party.');if(!await throttle(q,'ec:'+u.id,100,36e5))return er('Too many requests. Try again in a while.',429);
 const ex=(await q.prepare('SELECT DISTINCT '+KNM+' n FROM entries WHERE '+KPR).bind(u.ph,oth).all()).results.map(r=>r.n);
 t=ex.find(n=>n.toLowerCase()===t.toLowerCase())||t;const f=e.kh||'Personal';
 if(t.toLowerCase()===f.toLowerCase())return er('Pick a different khata.');
 const st=t.toLowerCase()==='personal'?null:t;
 {
  const copied=await createOnce(q,u.id,op,digest,[q.prepare("INSERT INTO entries(a,b,amt,dir,note,d,st,kh,due) VALUES(?,?,?,?,?,?,'a',?,?)").bind(u.ph,oth,e.amt,e.a===u.ph?e.dir:(e.dir==='g'?'r':'g'),e.note||'',e.d,st,e.due||null),revQ(q,e.a,e.b)]);
  if(copied instanceof Response)return copied;
  await pingRows(env,copied.at(-1).results);
 }
 if(e._oid)await bg(pushSend(env,'uid=?',[e._oid],{detail:(u.name||'Your party')+' copied an entry of '+fmt(e.amt)+' to khata “'+t+'”.'}));
 await lg(q,'user','entry_khata_copy',u.ph,oth);return J({ok:1})}

if(p==='/entry/act'){const R0=await q.batch([q.prepare(EQ).bind(+b.id,u.ph,u.id),q.prepare(PGQ).bind(+b.id,u.ph)]),e=R0[0].results[0],PG=!!(R0[1].results[0]&&R0[1].results[0].g);if(!e)return er('Entry not found.',404);
 const mine=e.a===u.ph,id=e.id,x=(sql,...a)=>q.prepare(sql).bind(...a).run();
 let ix=null;const pre=[];if(e._bk)return er('This party is blocked. Unblock to continue.');
 if(b.act==='accept'||b.act==='reject'){
  if(mine||e.st!=='p')return er('This request is no longer available.',409);
  const [changed,users]=await q.batch([
   q.prepare(`UPDATE entries SET st=? WHERE id=? AND b=? AND st='p'
    AND (id>COALESCE((SELECT cut FROM cuts WHERE uid=? AND ph=entries.a),0)
     OR EXISTS(SELECT 1 FROM cutx WHERE uid=? AND eid=entries.id)) RETURNING id`)
    .bind(b.act==='accept'?'a':'x',id,u.ph,u.id,u.id),
   revQ(q,e.a,e.b)]);
  if(!changed.results.length)return er('This request is no longer available.',409);
  await pingRows(env,users.results);await lg(q,'user','entry_'+b.act,u.ph,e.a);
  return J({ok:1})
 }
 if(e.st==='a'&&e.del&&!e.ereq&&b.act==='delete'&&e.del!==u.ph&&b.ok===1){
  const intent=await q.prepare('SELECT v FROM meta WHERE k=?').bind('move:'+id).first();
  if(intent){
   const m=JSON.parse(intent.v);
   if(m.peer!==u.id||m.uid!==e._oid)return moveConflict();
   return finishMove(env,q,e,m,intent.v,e.del);
  }
 }
 if(b.act==='delete'&&b.expectedRev!=null&&b.expectedRev!==u.rev)return er('Review this entry again.',409);
 if(b.act==='delete'&&e.st==='a'&&e.ereq)return er('An edit request is pending on this entry. Settle it first.');
 if(b.act==='delete'){
  if((e.st==='p'||e.st==='x')&&mine)pre.push(q.prepare('DELETE FROM entries WHERE id=? AND st=?').bind(id,e.st));
  else if(e.st==='a'&&!e.del&&PG)pre.push(q.prepare("DELETE FROM entries WHERE id=? AND st='a' AND del IS NULL AND ereq IS NULL").bind(id));   // other side not joined (or already deleted the party): no approval needed
  else if(e.st==='a'){if(!e.del){pre.push(q.prepare("UPDATE entries SET del=? WHERE id=? AND del IS NULL AND ereq IS NULL AND st='a'").bind(u.ph,id));ix={t:'x',id,f:u.ph,del:1}}else if(e.del!==u.ph){if(b.ok!==1)return er('The other person already asked to delete this entry. Check it, then agree or keep.',409);pre.push(q.prepare("DELETE FROM entries WHERE id=? AND st='a' AND del=? AND NOT EXISTS(SELECT 1 FROM meta WHERE k='move:'||entries.id)").bind(id,e.del))}}}   // the entry goes only when the other side taps "Agree and delete" (ok:1); a plain "Ask to delete" never deletes it
 else if(b.act==='keep'&&e.st==='a'&&e.del){pre.push(q.prepare('UPDATE entries SET del=NULL WHERE id=? AND del=?').bind(id,e.del),
   q.prepare("DELETE FROM meta WHERE k=? AND changes()=1").bind('move:'+id));ix={t:'x',id,f:u.ph,del:0}}
 else if(b.act==='eacc'&&e.st==='a'&&e.ereq){let r=null;try{r=JSON.parse(e.ereq)}catch(x2){}
  if(!r)await x('UPDATE entries SET ereq=NULL WHERE id=?',id);
  else{if(r.by===u.ph)return er('The other person has to accept this change.');
   await x('UPDATE entries SET amt=?,note=?,d=?,due=?,ereq=NULL WHERE id=?',r.amt,r.note||'',r.d,r.due||null,id);await lf(q,id,r.amt,r.d,r.note||'').run();
   if((r.due||null)!==(e.due||null)){try{await x('DELETE FROM dues WHERE eid=?',id)}catch(x2){}}
   await bg((async()=>{const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(r.by).first();if(o&&o.id===e._oid)await pushSend(env,'uid=?',[o.id],{detail:(u.name||'Your party')+' accepted your change to '+fmt(r.amt)+'.'})})())}}
 else if(b.act==='erej'&&e.st==='a'&&e.ereq){let r=null;try{r=JSON.parse(e.ereq)}catch(x2){}
  await x('UPDATE entries SET ereq=NULL WHERE id=?',id);   // requester cancels, or the other side rejects: nothing changes
  if(r&&r.by!==u.ph)await bg((async()=>{const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(r.by).first();if(o&&o.id===e._oid)await pushSend(env,'uid=?',[o.id],{detail:(u.name||'Your party')+' declined your change to '+fmt(r.amt)+'.'})})())}
 else return er('That action is not allowed.');
 if(b.act==='delete'&&!pre.length)return er('Entry changed. Refresh before deleting.',409);
 const w=pre;
 if(b.act==='delete'&&pre.length){
  // Check the reviewed version inside the same transaction as the destructive write.
  w.unshift(q.prepare(`INSERT INTO deletion_actor(actor,kind)
   SELECT ?1,'stale' WHERE NOT EXISTS(SELECT 1 FROM users WHERE id=?1 AND rev=?2)`).bind(u.id,u.rev));
 }
 if(ix?.del)w.push(q.prepare("SELECT v FROM meta WHERE k='pe:'||?").bind(id));
 w.push(revQ(q,e.a,e.b));let W;
 try{W=await financialBatch(q,u.id,b.ok===1&&b.act==='delete'?'approval':'khata',w)}
 catch(error){if(String(error).includes('deletion_actor.actor'))return er('Entry changed. Refresh before deleting.',409);if(String(error).includes('stale ledger request'))return er('The Ledger changed. Keep this entry and ask for a new request.',409);throw error}
 if(b.act==='delete'&&(!W[1]?.meta?.changes))return er('Entry changed. Refresh before deleting.',409);
 if(ix?.del)ix.at=Number(W.at(-2).results[0]?.v)||undefined;
 const rr=W[W.length-1].results,ry=ix&&env.INLINE_OFF!=='1'?rr.find(y=>y.id!==u.id):null;await pingRows(env,rr,ry?{id:ry.id,e:ix}:null);   // delete request / "keep" shows at once; a finished delete still goes through /sync (the Ledger link is detached)
 const said=(b.act==='keep'||(b.act==='delete'&&!PG))&&e.st==='a'&&e.del&&e.del!==u.ph;
 if(said&&e._oid)await bg(pushSend(env,'uid=?',[e._oid],{detail:(u.name||'Your party')+(b.act==='keep'?' kept the entry of ':' agreed to delete the entry of ')+fmt(e.amt)+'.'}));
 await lg(q,'user','entry_'+b.act,u.ph,mine?e.b:e.a);return J({ok:1})}
return er('Not found',404)};
// CORS: set ALLOWED_ORIGINS (comma separated, e.g. https://khata.example.com) and only those sites can read replies. Not set = open, as before.
export default{async scheduled(ev,env,ctx){await init(env.DB,env);try{if(await drainPush(env))await queueFanout(env,{prefix:'pq:'})}catch{console.error('Pending alert delivery deferred')}
 // Recovery ticks never change the existing reminder schedule.
 if(ev?.cron==='*/5 * * * *')return;
 try{await dueCheck(env,env.DB,null)}catch{console.error('Party reminder batch failed')}
 // card bill + Ledger reminders also go out with the app closed (each one is marked done once, so no repeats)
 if(!env.VAPID_PUBLIC||!env.VAPID_PRIVATE){
  await env.DB.prepare("DELETE FROM meta WHERE k GLOB 'pq:*' AND json_extract(v,'$.created')<?").bind(Date.now()-864e5).run();
 }
 // Forget detached non-secret registration-to-session hashes after logout or expiry.
 await env.DB.prepare("DELETE FROM meta WHERE (k GLOB 'ps:*' OR k GLOB 'px:*' OR k GLOB 'pd:*') AND NOT EXISTS (SELECT 1 FROM push_subs WHERE id=CAST(substr(meta.k,4) AS INTEGER))").run();
 for(const run of [acctDueCheck,ledgerDueCheck]){
  try{await run(env,env.DB,null)}catch(e){console.error('Scheduled reminder batch failed',run.name)}
 }},
async fetch(req,env,ctx){const t0=Date.now();let res;try{res=await main(req,env,ctx)}catch(e){console.error('worker error',req.method,new URL(req.url).pathname,e&&e.stack||e);res=new Response(JSON.stringify({error:'Server error. Please try again in a moment.'}),{status:500,headers:H})}if(res.status===101)return res;res.headers.set('server-timing','worker;dur='+(Date.now()-t0));
 const al=String(env.ALLOWED_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean);if(!al.length)return res;
 const o=req.headers.get('origin')||'',h=new Headers(res.headers);if(al.includes(o))h.set('access-control-allow-origin',o);else h.delete('access-control-allow-origin');h.set('vary','Origin');
 return new Response(res.body,{status:res.status,headers:h})}};

// One Hub per user: holds that user's open sockets and forwards revision pings
export class Hub{constructor(s,env){this.s=s;this.env=env;try{s.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping','pong'))}catch(e){}}   // keep-alive pings are answered without waking the Hub
async fetch(r){if(r.headers.get('Upgrade')==='websocket'){const[c,s]=Object.values(new WebSocketPair());this.s.acceptWebSocket(s);return new Response(null,{status:101,webSocket:c})}
 const U=new URL(r.url);
 if(U.pathname==='/fanout'){
  const job=await r.json();
  await this.s.storage.put('fanout',job);
  await this.arm(Date.now()+100);
  return new Response('ok');
 }
 if(U.pathname==='/retry'){
  const at=Date.now()+RETRY[0];
  for(const x of await r.json()){
   const key='r:'+x.sid+':'+x.registered+':'+x.msg.id;
   if(!await this.s.storage.get(key))await this.s.storage.put(key,{...x,n:0,at});
  }
  await this.arm(at);return new Response('ok');
 }
 let e=null;try{e=JSON.parse(U.searchParams.get('e')||'null')}catch(x){}
 const m=JSON.stringify(e?{r:+U.searchParams.get('r'),e}:{r:+U.searchParams.get('r')});this.s.getWebSockets().forEach(w=>{try{w.send(m)}catch(e){}});return new Response('ok')}
async arm(at){const c=await this.s.storage.getAlarm();if(c===null||at<c)await this.s.storage.setAlarm(at)}
async alarm(){
 const job=await this.s.storage.get('fanout');
 if(job){
  if(await fanoutPage(this.env,job)){
   await this.s.storage.put('fanout',job);
   await this.s.storage.setAlarm(Date.now()+250);
  }else await this.s.storage.delete('fanout');
  return;
 }
 const all=[...await this.s.storage.list({prefix:'r:'})].sort((a,b)=>a[1].at-b[1].at),due=all.filter(x=>x[1].at<=Date.now()).slice(0,15);   // small batches stay inside Worker limits
 for(const[k,v]of due){let x='retry';try{const s=v.uid&&v.registered&&(await devices(this.env.DB,'id=? AND uid=? AND at=?',[v.sid,v.uid,v.registered],1))[0];x=s?await pushOne(this.env,s,v.msg):'drop'}catch(e){}
  if(x!=='retry'||v.n+1>=RETRY.length||Date.now()+RETRY[v.n+1]>=v.msg.at+PUSH_TTL)await this.s.storage.delete(k);else await this.s.storage.put(k,{...v,n:v.n+1,at:Date.now()+RETRY[v.n+1]})}
 const rest=[...(await this.s.storage.list({prefix:'r:'})).values()];if(rest.length)await this.arm(Math.max(Date.now()+1000,Math.min(...rest.map(v=>v.at))))}
webSocketMessage(w,m){if(m==='ping')w.send('pong')}
webSocketClose(w){try{w.close()}catch(e){}}}
