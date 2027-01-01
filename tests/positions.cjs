// Posted amounts are money. Facility and unposted points are not money.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
 const p=await browser.newPage({serviceWorkers:'block'});
 await p.route('**/*',r=>r.request().url()==='http://localhost/index.html'?r.fulfill({path:'index.html'}):r.abort());
 await p.goto('http://localhost/index.html');
 if(await p.isVisible('#in'))await p.click('#in');
 const got=await p.evaluate(()=>{
  A={phone:'9000000000',name:'Fixture'};V.f={k:'all'};
  const amounts=fn=>{
   const n=document.createElement('div');n.innerHTML=fn();
   return [...n.querySelectorAll('.sum b')].map(x=>Number(x.textContent.replace(/[^0-9.-]/g,'')));
  };
  const scenario=(ob,change,bank=0)=>{
   const rows=change?[{id:1,acc:2,d:tod(),dir:change>0?'i':'o',amt:Math.abs(change),note:'Posted'}]:[];
   D={me:{},entries:[],links:[],ledger:{set:1,open:10000,accts:[{id:1,name:'Bank',kind:'b',ob:bank},{id:2,name:'Card',kind:'c',ob,points:500}],rows}};
   return [amounts(sumView),amounts(acctView)];
  };
  return [scenario(500000,0),scenario(500000,101),scenario(-10000,15000),scenario(0,5000),scenario(0,0,-15000),scenario(500000,-12000)];
 });
 // Cash and Bank excludes card surpluses. Summary still includes them.
 assert.deepEqual(got,[
  [[100,100,0],[100,100,0]],[[101.01,101.01,0],[100,100,0]],
  [[150,150,0],[100,100,0]],[[150,150,0],[100,100,0]],
  [[-50,100,150],[-50,100,150]],[[-20,100,120],[100,100,120]]
 ]);
 await p.evaluate(()=>lSheet('o'));
 const states=()=>p.locator('[data-k=ldo],[data-k=ldi]').evaluateAll(bs=>bs.map(b=>b.getAttribute('aria-pressed')));
 assert.deepEqual(await states(),['true','false']);
 await p.click('[data-k=ldi]');
 assert.deepEqual(await states(),['false','true']);
 const protectedAccount=await p.evaluate(async ()=>{
  hideSheet();V.sh={aid:2,t:'la'};
  const before=JSON.stringify(D.ledger);
  K.lax();
  const button=document.querySelector('.cfo [data-c="1"]');
  button.click();button.click();button.click();
  if(button.closest('.cfo').dataset.step!=='1')return false;
  for(let i=0;i<2;i++){await new Promise(resolve=>setTimeout(resolve,480));button.click()}
  return before===JSON.stringify(D.ledger)&&document.body.innerText.includes('opening balance and financial history');
 });
 assert(protectedAccount);
 // A bad inner snapshot must not inherit the outer session identity.
 for(const mode of ['owner','amount','valid']){
  await p.evaluate(mode=>{
   const u='9000000000',me={phone:mode==='owner'?'9000000001':u};
   const rows=[{id:1,dir:'o',d:'2026-01-02',amt:mode==='amount'?'100':100,acc:0}];
   localStorage.setItem('bk_a',JSON.stringify({phone:u,name:'Fixture',token:'local'}));
   localStorage.setItem('bk_d',JSON.stringify({u,r:3,d:{me,links:[],entries:[],ledger:{open:0,rows,accts:[]}}}));
  },mode);
  await p.reload();
  assert.equal(await p.evaluate(()=>D.ledger?.rows?.length||0),mode==='valid'?1:0,mode);
 }
 console.log('Card surplus, facility, overdraft, liquidity and Ledger direction passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
