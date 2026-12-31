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
   // One undated account must not erase a different account's dated opening.
   const unknownBank={id:1,name:'Legacy',kind:'b',ob:90000};
   const datedBank={id:2,name:'Dated',kind:'b',ob:30000,od:'2024-01-31'};
   const loan={id:3,name:'Loan',kind:'l',ob:-7000,od:'2023-01-01'};
   D.entries=[];D.ledger={set:1,open:60000,od:'2023-01-01',accts:[unknownBank],
    rows:[row(1,'o',10000,'Lunch',0,null,'2024-01-10')]};
   V.lt='all';V.f={k:'cus',a:'2024-01-01',b:'2024-01-31'};
   const balances=()=>{
    const div=document.createElement('div');div.innerHTML=sumView();
    return [...div.querySelectorAll('.acl .ac')].map(x=>x.querySelector('.row .r').textContent.trim());
   };
   out.cash=balances();out.ledger=values(ledgerView)[0];out.total=values(sumView)[0];
   out.now=values(acctView)[0];await save('Mixed-dates');
   D.ledger.accts.push(datedBank,loan);
   out.mixed=balances();V.f.b='2024-01-30';out.earlier=balances();
   V.f.b='2024-01-31';delete D.ledger.od;unknownBank.od='2023-01-01';
   out.reverse=balances();D.ledger.od='2023-01-01';delete loan.od;
   out.debt=balances();out.liquid=values(ledgerView)[0];out.worth=values(sumView)[0];
   await save('Known-liquid');
   V.f={k:'all'};out.live=values(sumView)[0];
   return out;
  },!!process.env.JSPDF_FILE);
  assert.deepEqual(results.cash,['₹500.00','Unavailable']);
  assert.deepEqual(results.mixed,['₹500.00','Unavailable','₹300.00','₹70.00']);
  assert.deepEqual(results.earlier,['₹500.00','Unavailable','₹0.00','₹70.00']);
  assert.deepEqual(results.reverse,['Unavailable','₹900.00','₹300.00','₹70.00']);
  assert.deepEqual(results.debt,['₹500.00','₹900.00','₹300.00','Unavailable']);
  assert.deepEqual([results.ledger,results.total,results.worth],['₹1,400.00','Unavailable','Unavailable']);
  assert.deepEqual([results.now,results.liquid,results.live],['₹1,400.00','₹1,700.00','₹1,630.00']);
  assert.deepEqual(results.old,['Unavailable','Unavailable','Unavailable','₹600.00']);
  assert.equal(results.dated[0],'₹0.00');assert.equal(results.current[0],'₹684.00');
  assert.equal(results.before[0],68400);assert.equal(results.after[0],82800);
  assert.deepEqual(results.before.slice(1),results.after.slice(1));
  const pdf=name=>{
   if(!process.env.JSPDF_FILE)return results[name];
   const bytes=Buffer.from(results[name]);
   if(process.env.REPORT_SAMPLES)fs.writeFileSync(require('node:path').join(process.env.REPORT_SAMPLES,name+'.pdf'),bytes);
   return bytes.toString('latin1');
  };
  assert.match(pdf('Mixed-dates'),/Closing balance[\s\S]*Unavailable/);
  assert.match(pdf('Known-liquid'),/Closing balance[\s\S]*Rs. 1,700.00/);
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
