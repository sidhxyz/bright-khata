// No live services. Browser navigation, delayed login and windowed history.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
 const p=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
 p.setDefaultTimeout(5000);
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',r=>['http://localhost/index.html','http://localhost/admin.html'].includes(r.request().url())?r.fulfill({path:new URL(r.request().url()).pathname.slice(1)}):r.abort());
 await p.goto('http://localhost/index.html');
 if(await p.isVisible('#in'))await p.click('#in');
 await p.evaluate(()=>gBtn(60));
 assert(await p.isVisible('[data-k=retryGoogle]'));
 await p.evaluate(()=>gSheet({name:'Fixture'}));
 for(const id of ['gc18','gct']){
  await p.click('label[for='+id+']');assert(await p.isChecked('#'+id));
 }
 await p.evaluate(()=>{hideSheet();gTfaSheet()});
 assert(await p.isVisible('[data-k=grecover]'));
 const ms=await p.evaluate(()=>{
  hideSheet();A={phone:'9000000000',name:'Fixture'};
  const d=tod(),rows=Array.from({length:20000},(_,i)=>({id:i+1,dir:'i',amt:100,acc:0,d,note:'Receipt '+(i+1)}));
  D={me:{},links:[{ph:'9000000001',n:'Two',id:1}],entries:[],ledger:{rows,accts:[],open:0}};
  V.pid=0;V.tab='l';V.lt='all';const start=performance.now();render();document.body.offsetHeight;return performance.now()-start;
 });
 assert(ms<3000);
 const list=p.locator('.ledger-pages');
 await list.waitFor();
 assert((await list.locator('.row').count())<300);
 const first=await list.innerText();
 await list.evaluate(el=>el.scrollTop=el.scrollHeight);
 await p.waitForFunction(()=>document.querySelector('.ledger-page:last-child .row'));
 assert.notEqual(await list.innerText(),first);
 await p.fill('#lq','Receipt 12345');
 await p.getByText('Receipt 12345',{exact:true}).first().waitFor();
 await p.evaluate(()=>{V.tab='k';V.pid=1;render();khSheet()});
 assert.equal(await p.locator('#ov [role=button] button').count(),0);
 await p.evaluate(()=>{hideSheet();profile()});
 assert.equal(await p.locator('[data-k=tfs]').count(),0);
 assert.doesNotMatch(await p.locator('#ov').innerText(),/Turn on 2FA|Google Authenticator/);
 assert.equal(await p.locator('[data-k=gchg]').innerText(),'Link');
 await p.evaluate(()=>{hideSheet();D.me={tfa:0,go:1,gem:'test@example.invalid'};profile()});
 assert.doesNotMatch(await p.locator('#ov').innerText(),/2FA|Google Authenticator|Google sign in|test@example/);
 await p.evaluate(()=>{hideSheet();D.me={tfa:1,go:1,gem:'test@example.invalid'};profile()});
 assert.equal(await p.locator('#ov [data-k=tfask],#ov [data-k=tfs],#ov [data-k=gchg]').count(),0);
 assert.doesNotMatch(await p.locator('#ov').innerText(),/2FA is on|Google sign in|test@example/);
 assert(await p.locator('#ov #pushrow').isVisible());
 assert(await p.locator('#ov [data-k=out]').isVisible());
 await p.goto('http://localhost/admin.html');
 const state=await p.evaluate(async()=>{
  K='fixture';T='users';
  const pending=[];
  call=()=>new Promise(resolve=>pending.push(resolve));
  UQ='a';const first=loadU(0);UQ='b';const second=loadU(0);
  const user={name:'B',ph:'9000000000',gonly:1,gre:1};
  pending[1]({users:[user],total:1});await second;
  pending[0]({users:[],total:0});await first;
  render();
  const renew=!!document.querySelector('[data-k=ug]');
  let called=false;call=async()=>{called=true};
  const b=document.querySelector('[data-k=ux]');
  const deleteReview=H.ux(b);
  document.querySelector('dialog input').value=user.ph;
  document.querySelector('dialog footer button').click();
  await deleteReview;
  T='resets';TF=[{id:1,verified:1,phone:user.ph,name:'B',exp:Date.now()+50000}];render();
  return [U[0].name,renew,called,document.querySelectorAll('nav button').length,document.querySelectorAll('[data-k=factor]').length];
 });
 assert.deepEqual(state,['B',true,false,5,2]);
 assert.deepEqual(errors,[]);
 console.log('Google fallback, consent, review, 20k scroll/search, khata and profile passed',ms,'ms initial render');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
