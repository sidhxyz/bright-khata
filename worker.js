// Bright Khata API: Cloudflare Worker + D1 (data) + Durable Object "Hub" (realtime pings)
const H={'content-type':'application/json','access-control-allow-origin':'*','access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'GET,POST,OPTIONS'};
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:H}),er=(m,s=400)=>J({error:m},s);
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
const hash=async(p,s)=>{const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(p),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new TextEncoder().encode(s),iterations:100000},k,256))};
const ph10=v=>String(v||'').replace(/\D/g,'').slice(-10);
const hub=(env,id)=>env.HUB.get(env.HUB.idFromName(String(id)));
// bump revision of the users matching `where`, then ping each of their open devices
async function bump(env,where,...a){const r=await env.DB.prepare(`UPDATE users SET rev=rev+1 WHERE ${where} RETURNING id,rev`).bind(...a).all();await Promise.all(r.results.map(x=>hub(env,x.id).fetch('https://hub/ping?r='+x.rev).catch(()=>0)))}

export default{async fetch(req,env){
const url=new URL(req.url),p=url.pathname,q=env.DB;
if(req.method==='OPTIONS')return new Response(null,{headers:H});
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
const t=(req.headers.get('authorization')||'').slice(7),u=t&&await q.prepare('SELECT * FROM users WHERE tok=?').bind(t).first();
if(!u)return er('Please sign in again.',401);

if(p==='/sync'){if(b.rev===u.rev)return J({same:1,rev:u.rev});
 await q.prepare('INSERT OR IGNORE INTO parties(uid,ph) SELECT ?1,CASE WHEN a=?2 THEN b ELSE a END FROM entries WHERE a=?2 OR b=?2').bind(u.id,u.ph).run();
 const L=(await q.prepare('SELECT p.id,p.ph,p.n,x.name rn FROM parties p LEFT JOIN users x ON x.ph=p.ph WHERE p.uid=?').bind(u.id).all()).results;
 const E=(await q.prepare('SELECT * FROM entries WHERE a=?1 OR b=?1 ORDER BY id').bind(u.ph).all()).results,m={};L.forEach(l=>m[l.ph]=l.id);
 return J({rev:u.rev,links:L,entries:E.map(e=>{const me=e.a===u.ph;return{id:e.id,link:m[me?e.b:e.a],st:e.st,dir:me?e.dir:e.dir==='g'?'r':'g',amt:e.amt,note:e.note,d:e.d,mine:me,del:e.del?(e.del===u.ph?'me':'them'):null}})})}

if(p==='/party'){const ph=ph10(b.phone);if(ph.length!==10||ph===u.ph)return er('Enter a valid 10-digit mobile.');
 await q.prepare('INSERT INTO parties(uid,ph,n) VALUES(?,?,?) ON CONFLICT(uid,ph) DO UPDATE SET n=excluded.n').bind(u.id,ph,String(b.name||'').trim().slice(0,40)).run();
 const r=await q.prepare('SELECT id FROM parties WHERE uid=? AND ph=?').bind(u.id,ph).first();await bump(env,'id=?',u.id);return J({id:r.id})}

if(p==='/entry'){const ph=ph10(b.phone),amt=Math.round(+b.amt);if(ph.length!==10||ph===u.ph)return er('Invalid party.');if(!(amt>0&&amt<1e11))return er('Enter a valid amount.');
 const d=/^\d{4}-\d\d-\d\d$/.test(b.date)?b.date:new Date().toISOString().slice(0,10);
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
