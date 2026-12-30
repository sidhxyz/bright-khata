// Synthetic Chromium only. Run from the repository root.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const p=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',timezoneId:'Asia/Kolkata',reducedMotion:'reduce'});
  await p.route('**/*',r=>r.request().url()==='http://localhost/index.html'?r.fulfill({path:'index.html'}):r.abort());
  p.setDefaultTimeout(60000);
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-28T09:00Z'));
  await p.goto("http://localhost/index.html");if(await p.isVisible("#in"))await p.click("#in");
  const fs=require('node:fs');
  if(process.env.JSPDF_FILE)await p.addScriptTag({path:process.env.JSPDF_FILE});
  const results=await p.evaluate(async real=>{
   if(!real)window.jspdf={jsPDF:class {
    labels=[];setFont(){} setFontSize(){} setTextColor(){} setFillColor(){} setDrawColor(){}
    roundedRect(){} rect(){} circle(){} line(){} addImage(){} setLineWidth(){}
    getTextWidth(t){return t.length} text(t){this.labels.push(t)}
    getNumberOfPages(){return 1} setPage(){} addPage(){}
    output(){return new Blob([this.labels.join('\n')])}
   }};
   A={name:'Asha Demo',phone:'9000000000',token:'test'};
   const d='2026-12-28',l={id:1,ph:'9000000001',n:'Meera Demo'};
   const row=(id,dir,amt,note,acc,expense,date=d)=>({id,dir,amt,note,acc,d:date,expense,pend:0,own:1});
   const bank={id:1,name:'Savings',kind:'b',ob:60000,od:d};
   D={rev:1,lv:1,me:{phone:A.phone,name:A.name},links:[l],
    entries:[{link:1,id:1,dir:'g',amt:12500,note:'Supplies',d,mine:true,st:'a'},
     {link:1,id:2,dir:'g',amt:78900,note:'Approval',d,st:'p'}],
    notes:[],krs:[],kds:[],ors:[],sx:[],income:true,expenses:true,
    ledger:{set:1,open:0,accts:[bank,{id:2,name:'Demo card',kind:'c',ob:0}],
    rows:[row(1,'o',10100,'Books',0,'Education','2026-11-13'),row(2,'o',6500,'Lunch',1,'Food'),row(3,'i',1,'Cashback',2,'Cashback'),row(4,'i',25000,'Gift',1,null)]}};
   const out={},all={k:'all'},day={k:'cus',a:d,b:d};
   V.f={k:'cus',a:'2026-12-01',b:d};V.lt='all';V.lq=V.pq='';V.tab='l';
   async function save(name,party=false){
    const {blob}=await (party?mkPdf(l):mkLPdf());
    out[name]=real?Array.from(new Uint8Array(await blob.arrayBuffer())):await blob.text();
   }
   const values=view=>{
    const div=document.createElement('div');div.innerHTML=view();
    return [...div.querySelectorAll('.sum b')].map(n=>n.textContent);
   };
   await save('December');V.f=day;await save('Start-day');
   V.f={k:'cus',a:'2026-01-01',b:'2026-01-31'};
   out.dated=values(ledgerView);delete bank.od;
   out.old=[...values(sumView),values(ledgerView)[0]];
   await save('Unknown-date');V.f=all;out.current=values(ledgerView);bank.od=d;
   V.lq='Lunch';await save('Ledger-search');V.lq='';
   V.pq='Supplies';await save('Khata-search',true);V.pq='';
   V.f={k:'due'};await save('Due',true);V.f=all;
   const entry={...row(5,'i',14400,'Review144',0,null),pend:1};
   D.ledger.rows.push(entry);V.lt='n';
   await save('Pending-only');out.before=[lbal(),...values(expenseView)];
   V.lt='all';await save('Mixed');
   D.ledger.rows.push({...row(6,'o',1200,'UnassignedOut',0,null),pend:1});
   V.lt='o';await save('Pending-out');D.ledger.rows.pop();
   V.lt='all';entry.pend=0;entry.acc=1;
   out.after=[lbal(),...values(expenseView)];await save('Assigned');
   V.lt='n';await save('Empty-pending');
   return out;
  },!!process.env.JSPDF_FILE);
  assert.deepEqual(results.old,Array(4).fill('Unavailable'));
  assert.equal(results.dated[0],'₹0.00');assert.equal(results.current[0],'₹684.00');
  assert.equal(results.before[0],68400);assert.equal(results.after[0],82800);
  assert.deepEqual(results.before.slice(1),results.after.slice(1));
  const pdf=name=>{
   if(!process.env.JSPDF_FILE)return results[name];
   const bytes=Buffer.from(results[name]);
   if(process.env.REPORT_SAMPLES)fs.writeFileSync(require('node:path').join(process.env.REPORT_SAMPLES,name+'.pdf'),bytes);
   return bytes.toString('latin1');
  };
  const dec=pdf('December');
  assert.match(dec,/Opening balance[\s\S]*?-Rs. 101.00[\s\S]*?Opening adjustment: Savings[\s\S]*?Rs. 600.00[\s\S]*?Total[\s\S]*?Rs. 65.00[\s\S]*?Rs. 250.00[\s\S]*?Closing balance[\s\S]*?Rs. 684.00/);
  assert.equal(pdf('Start-day').split('Opening adjustment: Savings').length,2);
  assert.match(pdf('Unknown-date'),/Closing balance[\s\S]*Unavailable/);
  for(const [file,term] of [['Ledger-search','Lunch'],['Khata-search','Supplies']]){
   const s=pdf(file);assert.ok(s.includes('Search: '+term));assert.doesNotMatch(s,/due date only|Approval/);
  }
  assert.match(pdf('Due'),/Entries with a due date/);
  for(const name of ['Pending-only','Mixed']){
   const s=pdf(name);assert.match(s,/Review144[\s\S]*Money In[\s\S]*Needs Account[\s\S]*Pending Money In: Rs. 144.00/);
   assert.doesNotMatch(s,/Approval/);
   assert.match(s,name==='Mixed'?/Closing balance[\s\S]*Rs. 684.00/:/Net of selected entries[\s\S]*Rs. 0.00/);
  }
  assert.match(pdf('Pending-out'),/Pending Money Out: Rs. 12.00/);
  assert.doesNotMatch(pdf('Pending-out'),/Review144/);
  const posted=pdf('Assigned');assert.equal(posted.split('Review144').length,2);
  assert.doesNotMatch(posted,/Needs Account/);assert.match(posted,/Closing balance[\s\S]*Rs. 828.00/);
  assert.match(pdf('Empty-pending'),/Pending Money In: Rs. 0.00/);
  assert.deepEqual(errors,[]);console.log('Opening bridge, legacy dates, filters, pending and assigned statements passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
