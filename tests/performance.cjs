// Playwright, offline synthetic fixtures. Run from the repository root.
const {chromium}=require('playwright');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const digest=s=>createHash('sha256').update(s).digest('hex');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 async function measure(path){
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  await page.route('**/*',route=>route.request().url()==='http://localhost/index.html'
    ?route.fulfill({path,contentType:'text/html'}):route.abort());
  await page.goto('http://localhost/index.html');
  await page.keyboard.press('Escape');
  const result=await page.evaluate(()=>{
   A={phone:'9000000000',name:'Fixture'};
   const date=tod();
   const links=Array.from({length:100},(_,i)=>({id:i+1,n:'Party '+i,ph:String(9100000000+i),rn:i%2?'Joined':''}));
   const entries=Array.from({length:5000},(_,i)=>({
    id:i+1,link:i%100+1,amt:101+i,dir:i%7<3?'g':'r',st:i%13?'a':'p',
    d:date,due:i%11?'':date,kh:i%3?'Work':'Personal',mine:!!(i%2)
   }));
   const rows=entries.slice(0,1000).map((e,i)=>({...e,dir:i%3?'i':'o',acc:i%3,pend:i%19===0,note:'Item '+i}));
   D={links,entries,ledger:{rows,accts:[{id:1,kind:'b',name:'Bank',ob:100},{id:2,kind:'c',name:'Card',ob:100000}],open:0}};
   localStorage.setItem('bk_seen','{}');
   const samples={},output=[];
   for(const [name,tab,sort] of [['Home','k','recent'],['Pending','k','pending'],['Ledger','l','recent']]){
    V.tab=tab;V.ls=sort;
    const times=[];
    for(let i=0;i<9;i++){
     const t=performance.now();render();document.body.offsetHeight;
     if(i>1)times.push(performance.now()-t);
    }
    samples[name]=+times.sort((a,b)=>a-b)[3].toFixed(1);
    output.push(document.querySelector('#app').innerHTML);
   }
   const times=[];
   for(let i=0;i<7;i++){
    rows[501].note='Edited '+i;
    const start=performance.now();render();document.body.offsetHeight;
    times.push(performance.now()-start);
   }
   samples.Edit=+times.sort((a,b)=>a-b)[3].toFixed(1);
   const snapshot=()=>{render();output.push(document.querySelector('#app').innerHTML)};
   snapshot();
   rows.unshift({...rows[1],id:6000,amt:999});snapshot();
   rows.splice(300,1);snapshot();
   V.lq='Edited';snapshot();
   V.lq='No results expected';snapshot();
   V.lq='';V.lt='n';snapshot();
   V.lt='all';snapshot();
   V.tab='k';
   for(const filter of ['all','get','give','due','new','stale','zero']){
    V.lf=filter;
    for(const sort of ['recent','name','pending','high']){
     V.ls=sort;output.push(home());
    }
   }
   V.lf='all';V.ls='recent';
   snapshot();links[0].n="New name";snapshot();
   const before=home();entries[1].amt+=50000;
   if(home()===before)throw Error('Stale balance after in-place edit');
   snapshot();output.push(home(),sumView(),acctDetail(1));
   return {samples,html:output.join('\n')};
  });
  await page.close();
  for(const [view,ms] of Object.entries(result.samples))assert(ms<2000,view+' median exceeded two seconds');
  console.log(path,result.samples,'median ms');
  return digest(result.html);
 }
 try{
  const baseline=process.env.BASELINE&&await measure(process.env.BASELINE);
  const hash=await measure('index.html');
  if(baseline)assert.equal(hash,baseline,'Rendered output changed');
  console.log('Rendered output SHA-256',hash);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
