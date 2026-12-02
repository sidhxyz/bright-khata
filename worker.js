// Bright Khata API: Cloudflare Worker + D1 (data) + Durable Object "Hub" (realtime pings)
const H={'content-type':'application/json','access-control-allow-origin':'*','access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'GET,POST,OPTIONS'};
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:H}),er=(m,s=400)=>J({error:m},s);
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
const hash=async(p,s)=>{const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(p),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new TextEncoder().encode(s),iterations:100000},k,256))};
const ph10=v=>String(v||'').replace(/\D/g,'').slice(-10);
const hub=(env,id)=>env.HUB.get(env.HUB.idFromName(String(id)));
// bump revision of the users matching `where`, then ping each of their open devices
async function bump(env,where,...a){const r=await env.DB.prepare(`UPDATE users SET rev=rev+1 WHERE ${where} RETURNING id,rev`).bind(...a).all();await Promise.all(r.results.map(x=>hub(env,x.id).fetch('https://hub/ping?r='+x.rev).catch(()=>0)))}

// balance from MY side with party `o`, accepted entries only: >0 = they owe me, <0 = I owe them
const BALQ="SELECT COALESCE(SUM(CASE WHEN (a=?1)=(dir='g') THEN amt ELSE -amt END),0) b FROM entries WHERE st='a' AND ((a=?1 AND b=?2) OR (a=?2 AND b=?1))";
// in-app notification for a user (shows in the bell), then ping their devices
const note=async(env,uid,kind,ph,name,amt)=>{const q=env.DB;await q.prepare('INSERT INTO notes(uid,kind,ph,name,amt,at) VALUES(?,?,?,?,?,?)').bind(uid,kind,ph,name,amt||0,Date.now()).run();
 await q.prepare('DELETE FROM notes WHERE uid=?1 AND id NOT IN (SELECT id FROM notes WHERE uid=?1 ORDER BY id DESC LIMIT 100)').bind(uid).run();await bump(env,'id=?',uid)};

// ---- Auto-migration: runs once per Worker start, safe to repeat (errors for "already exists" are ignored) ----
const MIG=[
"CREATE TABLE IF NOT EXISTS cuts(uid INTEGER NOT NULL,ph TEXT NOT NULL,cut INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(uid,ph))",   // hides a deleted party's old entries from ONE user
"CREATE TABLE IF NOT EXISTS resets(id INTEGER PRIMARY KEY AUTOINCREMENT,ph TEXT NOT NULL,name TEXT,at INTEGER NOT NULL,done INTEGER NOT NULL DEFAULT 0)", // forgot-password requests
"ALTER TABLE users ADD COLUMN upi TEXT",
"CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY AUTOINCREMENT,uid INTEGER NOT NULL,kind TEXT NOT NULL,ph TEXT,name TEXT,amt INTEGER,at INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0)",   // bell notifications: kind del / pay
"CREATE TABLE IF NOT EXISTS blocks(uid INTEGER NOT NULL,ph TEXT NOT NULL,PRIMARY KEY(uid,ph))"];   // uid has blocked ph
let ready=0;const init=async q=>{if(ready)return;for(const m of MIG){try{await q.prepare(m).run()}catch(e){}}ready=1};
const safeEq=(a,b)=>{a=String(a);b=String(b);let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0};
const UPI=/^[\w.\-]{2,64}@[a-z][a-z0-9]{1,31}$/;

export default{async fetch(req,env){
const url=new URL(req.url),p=url.pathname,q=env.DB;
if(req.method==='OPTIONS')return new Response(null,{headers:H});
await init(q);
if(p==='/ws'){const u=await q.prepare('SELECT id FROM users WHERE tok=?').bind(url.searchParams.get('t')||'').first();return u?hub(env,u.id).fetch(req):new Response('no',{status:401})}
if(req.method!=='POST')return er('Not found',404);
const b=await req.json().catch(()=>({}));
if(p==='/signup'){const ph=ph10(b.phone),name=String(b.name||'').trim().slice(0,40),pw=String(b.password||'');
 if(ph.length!==10)return er('Enter a 10-digit mobile number.');if(!name)return er('Enter your name.');if(pw.length<6)return er('Password must be at least 6 characters.');
 if(await q.prepare('SELECT 1 FROM users WHERE ph=?').bind(ph).first())return er('This mobile is already registered. Sign in.',409);
 const salt=crypto.randomUUID(),tok=crypto.randomUUID()+crypto.randomUUID();
 await q.prepare('INSERT INTO users(ph,name,salt,pw,tok) VALUES(?,?,?,?,?)').bind(ph,name,salt,await hash(pw,salt),tok).run();
 await bump(env,'id IN (SELECT uid FROM parties WHERE ph=?)',ph);
 return J({token:tok,name,phone:ph})}
if(p==='/login'){const u=await q.prepare('SELECT * FROM users WHERE ph=?').bind(ph10(b.phone)).first();
 if(!u||u.pw!==await hash(String(b.password||''),u.salt))return er('Wrong mobile or password.',401);return J({token:u.tok,name:u.name,phone:u.ph})}
if(p==='/forgot'){const ph=ph10(b.phone);
 if(ph.length===10){const x=await q.prepare('SELECT name FROM users WHERE ph=?').bind(ph).first();
  if(x){await q.prepare('DELETE FROM resets WHERE ph=? AND done=0').bind(ph).run();await q.prepare('INSERT INTO resets(ph,name,at) VALUES(?,?,?)').bind(ph,x.name,Date.now()).run()}}
 return J({ok:1})} // always ok: never reveals whether the number is registered
if(p==='/admin'){if(!env.ADMIN_KEY||!safeEq(b.key||'',env.ADMIN_KEY))return er('Wrong admin key.',403);
 if(b.act==='list')return J({reqs:(await q.prepare('SELECT id,ph phone,name,at,done FROM resets ORDER BY at DESC LIMIT 100').all()).results});
 if(b.act==='reset'){const r=await q.prepare('SELECT ph FROM resets WHERE id=?').bind(+b.id).first(),pw=String(b.pw||'');if(!r)return er('Request not found.',404);if(pw.length<6)return er('Password must be at least 6 characters.');
  const salt=crypto.randomUUID(),tok=crypto.randomUUID()+crypto.randomUUID(); // new token signs the user out of old devices
  await q.prepare('UPDATE users SET salt=?,pw=?,tok=? WHERE ph=?').bind(salt,await hash(pw,salt),tok,r.ph).run();
  await q.prepare('UPDATE resets SET done=1 WHERE id=?').bind(+b.id).run();return J({ok:1})}
 if(b.act==='dismiss'){await q.prepare('DELETE FROM resets WHERE id=?').bind(+b.id).run();return J({ok:1})}
 return er('Unknown action.')}
const t=(req.headers.get('authorization')||'').slice(7),u=t&&await q.prepare('SELECT * FROM users WHERE tok=?').bind(t).first();
if(!u)return er('Please sign in again.',401);

if(p==='/lookup'){const ph=ph10(b.phone);if(ph.length!==10)return er('Enter a 10-digit mobile.');if(ph===u.ph)return er('That is your own number.');
 const x=await q.prepare('SELECT name FROM users WHERE ph=?').bind(ph).first();return J(x?{found:1,name:x.name}:{found:0})} // signed-in users only; returns the name, nothing else

if(p==='/profile'){const name=String(b.name||'').trim().slice(0,40),upi=String(b.upi||'').trim().toLowerCase().slice(0,64);
 if(!name)return er('Enter your name.');if(upi&&!UPI.test(upi))return er('Enter a valid UPI ID like name@bank.');
 await q.prepare('UPDATE users SET name=?,upi=? WHERE id=?').bind(name,upi||null,u.id).run();
 await bump(env,'id=? OR id IN (SELECT uid FROM parties WHERE ph=?)',u.id,u.ph);return J({ok:1})}

if(p==='/password'){const nw=String(b.new||'');if(u.pw!==await hash(String(b.old||''),u.salt))return er('Current password is wrong.',400);
 if(nw.length<6)return er('New password must be at least 6 characters.');
 const salt=crypto.randomUUID();await q.prepare('UPDATE users SET salt=?,pw=? WHERE id=?').bind(salt,await hash(nw,salt),u.id).run();return J({ok:1})}

if(p==='/party/delete'){const l=await q.prepare('SELECT ph FROM parties WHERE id=? AND uid=?').bind(+b.id,u.id).first();if(!l)return er('Party not found.',404);
 const bl=(await q.prepare(BALQ).bind(u.ph,l.ph).first()).b;if(bl)return er('Balance is not settled ('+(bl>0?'you will get ':'you will give ')+'Rs '+(Math.abs(bl)/100).toFixed(2)+'). Settle it first to delete this party.');
 const m=await q.prepare('SELECT MAX(id) m FROM entries WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)').bind(u.ph,l.ph).first();
 await q.prepare('INSERT INTO cuts(uid,ph,cut) VALUES(?,?,?) ON CONFLICT(uid,ph) DO UPDATE SET cut=excluded.cut').bind(u.id,l.ph,m&&m.m||0).run();
 await q.prepare('DELETE FROM parties WHERE id=? AND uid=?').bind(+b.id,u.id).run();
 const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(l.ph).first();if(o)await note(env,o.id,'del',u.ph,u.name,0);   // tell the other person
 await bump(env,'id=?',u.id);return J({ok:1})}

if(p==='/party/block'){const l=await q.prepare('SELECT ph FROM parties WHERE id=? AND uid=?').bind(+b.id,u.id).first();if(!l)return er('Party not found.',404);
 if(b.on)await q.prepare('INSERT OR IGNORE INTO blocks(uid,ph) VALUES(?,?)').bind(u.id,l.ph).run();else await q.prepare('DELETE FROM blocks WHERE uid=? AND ph=?').bind(u.id,l.ph).run();
 await bump(env,'id=?',u.id);return J({ok:1})}

if(p==='/pay/request'){const l=await q.prepare('SELECT ph FROM parties WHERE id=? AND uid=?').bind(+b.id,u.id).first();if(!l)return er('Party not found.',404);
 const o=await q.prepare('SELECT id FROM users WHERE ph=?').bind(l.ph).first();if(!o)return er('This party is not on Bright Khata yet, so they cannot get a notification.');
 if(await q.prepare('SELECT 1 FROM blocks WHERE (uid=?1 AND ph=?2) OR (uid=?3 AND ph=?4)').bind(u.id,l.ph,o.id,u.ph).first())return er('You cannot send a request to this party.');
 const bl=(await q.prepare(BALQ).bind(u.ph,l.ph).first()).b;if(bl<=0)return er('Nothing to collect. This party does not owe you.');
 const last=await q.prepare("SELECT at FROM notes WHERE uid=? AND kind='pay' AND ph=? ORDER BY id DESC LIMIT 1").bind(o.id,u.ph).first();
 if(last&&Date.now()-last.at<36e5)return er('Request already sent. You can send it again after 1 hour.');
 await note(env,o.id,'pay',u.ph,u.name,bl);return J({ok:1})}

if(p==='/note'){if(b.act==='read')await q.prepare(b.id?'UPDATE notes SET seen=1 WHERE uid=? AND id=?':'UPDATE notes SET seen=1 WHERE uid=?').bind(...(b.id?[u.id,+b.id]:[u.id])).run();
 else if(b.act==='clear')await q.prepare(b.id?'DELETE FROM notes WHERE uid=? AND id=?':'DELETE FROM notes WHERE uid=?').bind(...(b.id?[u.id,+b.id]:[u.id])).run();else return er('Unknown action.');
 return J({ok:1})}

if(p==='/sync'){if(b.rev===u.rev)return J({same:1,rev:u.rev});
 await q.prepare('DELETE FROM cuts WHERE uid=?1 AND EXISTS(SELECT 1 FROM entries e WHERE ((e.a=?2 AND e.b=cuts.ph) OR (e.b=?2 AND e.a=cuts.ph)) AND e.id>cuts.cut)').bind(u.id,u.ph).run();
 await q.prepare('INSERT OR IGNORE INTO parties(uid,ph) SELECT ?1,e.o FROM (SELECT CASE WHEN a=?2 THEN b ELSE a END o,id FROM entries WHERE a=?2 OR b=?2) e LEFT JOIN cuts c ON c.uid=?1 AND c.ph=e.o WHERE e.id>COALESCE(c.cut,0) GROUP BY e.o').bind(u.id,u.ph).run();
 const L=(await q.prepare('SELECT p.id,p.ph,p.n,x.name rn,x.upi u,(SELECT COUNT(*) FROM blocks k WHERE k.uid=p.uid AND k.ph=p.ph) bl FROM parties p LEFT JOIN users x ON x.ph=p.ph WHERE p.uid=?').bind(u.id).all()).results;
 const E=(await q.prepare('SELECT e.* FROM entries e LEFT JOIN cuts c ON c.uid=?2 AND c.ph=(CASE WHEN e.a=?1 THEN e.b ELSE e.a END) WHERE (e.a=?1 OR e.b=?1) AND e.id>COALESCE(c.cut,0) ORDER BY e.id').bind(u.ph,u.id).all()).results,m={};L.forEach(l=>m[l.ph]=l.id);
 const N=(await q.prepare('SELECT id,kind,ph,name,amt,at,seen FROM notes WHERE uid=? ORDER BY id DESC LIMIT 50').bind(u.id).all()).results;
 return J({rev:u.rev,notes:N,me:{name:u.name,phone:u.ph,upi:u.upi||''},links:L,entries:E.map(e=>{const me=e.a===u.ph;return{id:e.id,link:m[me?e.b:e.a],st:e.st,dir:me?e.dir:e.dir==='g'?'r':'g',amt:e.amt,note:e.note,d:e.d,mine:me,del:e.del?(e.del===u.ph?'me':'them'):null}})})}

if(p==='/party'){const ph=ph10(b.phone);if(ph.length!==10||ph===u.ph)return er('Enter a valid 10-digit mobile.');
 await q.prepare('DELETE FROM cuts WHERE uid=? AND ph=?').bind(u.id,ph).run();
 await q.prepare('INSERT INTO parties(uid,ph,n) VALUES(?,?,?) ON CONFLICT(uid,ph) DO UPDATE SET n=excluded.n').bind(u.id,ph,String(b.name||'').trim().slice(0,40)).run();
 const r=await q.prepare('SELECT id FROM parties WHERE uid=? AND ph=?').bind(u.id,ph).first();await bump(env,'id=?',u.id);return J({id:r.id})}

if(p==='/entry'){const ph=ph10(b.phone),amt=Math.round(+b.amt);if(ph.length!==10||ph===u.ph)return er('Invalid party.');if(!(amt>0&&amt<1e11))return er('Enter a valid amount.');
 const d=/^\d{4}-\d\d-\d\d$/.test(b.date)?b.date:new Date().toISOString().slice(0,10);
 const bk=await q.prepare('SELECT uid FROM blocks WHERE (uid=?1 AND ph=?2) OR (ph=?3 AND uid=(SELECT id FROM users WHERE ph=?2))').bind(u.id,ph,u.ph).first();
 if(bk)return er(bk.uid===u.id?'You blocked this party. Unblock to add entries.':'You cannot add entries for this party.');
 await q.prepare('DELETE FROM cuts WHERE uid=? AND ph=?').bind(u.id,ph).run();
 await q.prepare('INSERT INTO parties(uid,ph,n) VALUES(?,?,?) ON CONFLICT(uid,ph) DO NOTHING').bind(u.id,ph,String(b.name||'').slice(0,40)||null).run();
 await q.prepare("INSERT INTO entries(a,b,amt,dir,note,d,st) VALUES(?,?,?,?,?,?,'p')").bind(u.ph,ph,amt,b.dir==='r'?'r':'g',String(b.note||'').slice(0,60),d).run();
 await bump(env,'ph IN (?,?)',u.ph,ph);return J({ok:1})}

if(p==='/entry/act'){const e=await q.prepare('SELECT * FROM entries WHERE id=? AND (a=? OR b=?)').bind(+b.id,u.ph,u.ph).first();if(!e)return er('Entry not found.',404);
 const mine=e.a===u.ph,id=e.id,x=(sql,...a)=>q.prepare(sql).bind(...a).run();
 if(b.act==='accept'&&e.st==='p'&&!mine)await x("UPDATE entries SET st='a' WHERE id=?",id);
 else if(b.act==='reject'&&e.st==='p'&&!mine)await x("UPDATE entries SET st='x' WHERE id=?",id);
 else if(b.act==='delete'){
  if((e.st==='p'||e.st==='x')&&mine)await x('DELETE FROM entries WHERE id=?',id);
  else if(e.st==='a'){if(!e.del)await x('UPDATE entries SET del=? WHERE id=?',u.ph,id);else if(e.del!==u.ph)await x('DELETE FROM entries WHERE id=?',id)}}
 else if(b.act==='keep'&&e.st==='a'&&e.del)await x('UPDATE entries SET del=NULL WHERE id=?',id);
 else return er('That action is not allowed.');
 await bump(env,'ph IN (?,?)',e.a,e.b);return J({ok:1})}
return er('Not found',404)}};

// One Hub per user: holds that user's open sockets and forwards revision pings
export class Hub{constructor(s){this.s=s}
async fetch(r){if(r.headers.get('Upgrade')==='websocket'){const[c,s]=Object.values(new WebSocketPair());this.s.acceptWebSocket(s);return new Response(null,{status:101,webSocket:c})}
 const m=JSON.stringify({r:+new URL(r.url).searchParams.get('r')});this.s.getWebSockets().forEach(w=>{try{w.send(m)}catch(e){}});return new Response('ok')}
webSocketMessage(w,m){if(m==='ping')w.send('pong')}
webSocketClose(w){try{w.close()}catch(e){}}}
