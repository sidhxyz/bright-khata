// Offline fixtures. Run with optional JSPDF_FILE pointing to the pinned CDN library.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const pdfFile=process.env.JSPDF_FILE;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  const errors=[];
  p.setDefaultTimeout(5000);
  p.on('pageerror',err=>errors.push(err.message));
  await p.route('**/*',route=>{
   if(route.request().url()==='http://localhost/index.html')return route.fulfill({path:'index.html'});
   return route.abort();
  });
  await p.goto('http://localhost/index.html');
  if(await p.isVisible('#in'))await p.click('#in');
  await p.evaluate(()=>{
   A={phone:'9000000000',name:'Fixture',token:'fixture'};
   const base={d:'2026-09-01',st:'a',link:1,amt:10000,dir:'g',note:'NoDue'};
   D={links:[{id:1,n:'PartyA',ph:'9000000001'},{id:2,n:'PartyB',ph:'9000000002'}],
    me:{phone:A.phone,upi:'test@fixture'},
    entries:[
     {...base,id:1,due:'2099-05-01',kh:'Store',note:'DueRow',amt:5025},
     {...base,id:2,dir:'r',amt:2000,kh:'Store'},
     {...base,id:3,kh:'Store',st:'p',note:'PendingRow',due:'2099-05-01'},
     {...base,id:4,kh:'Other',note:'OtherRow'}
    ],
    ledger:{open:100000,set:1,rows:[
     {id:1,acc:2,dir:'o',note:'Credit',amt:25000,d:'2026-09-01'},
     {id:2,acc:1,dir:'i',note:'Income',amt:7512,d:'2026-09-02',due:'2099-05-01'},
     {id:3,acc:0,dir:'o',note:'CashOut',amt:1005,d:'2026-09-03'},
     {id:4,acc:3,dir:'i',note:'LoanPaid',amt:500,d:'2026-09-04'},
     {id:5,acc:0,dir:'o',note:'Unposted',amt:99999,d:'2026-09-04',pend:1}
    ],accts:[
     {id:1,kind:'b',name:'Bank',ob:0,isdef:1},
     {id:2,kind:'c',name:'Card',ob:50000},
     {id:3,kind:'l',name:'Loan',ob:-5000}
    ]}};
   V.tab='k';V.lf='due';V.f={k:'due'};V.khp=1;V.kh='Store';
   render();
   window.calls=[];
   api=async(path,body)=>{calls.push([path,body]);return {ok:1}};
   sync=async()=>{};
  });
  assert.equal(await p.locator('[data-k="lfq"][data-v="due"]').innerText(),'Has due date');
  assert(await p.isVisible('[data-k="open"][data-id="1"]'));
  assert.deepEqual(await p.evaluate(()=>{
   const before=lbal();
   localStorage.setItem(labelKey(ATK),JSON.stringify({bank:'Loan from bank'}));
   return [before,lbal(),LG().open,tyl(LG().accts[0]),oweAmt(50000,accBals()[2]),oweAmt(-5000,accBals()[3])];
  }),[106507,106507,100000,'Loan from bank',25000,4500]);
  const share=await p.evaluate(()=>{
   const prev=V.pid;V.pid=1;let url;
   window.open=x=>{url=decodeURIComponent(x)};K.wa();V.pid=prev;return url;
  });
  assert(share.includes('Khata: Store')&&share.includes('₹30.25'));
  // Select an explicit account, including Cash, even with a different default.
  for(const id of [0,2,3,1]){
   await p.evaluate(i=>acctMenu(i),id);
   await p.locator('[data-k=ade]').click();
   assert.equal(await p.evaluate(()=>V.sh.acc),id);
   await p.fill('#ea','12.34');
   await p.click('[data-k=lsv]');
   assert.deepEqual(await p.evaluate(()=>{const [url,b]=calls.at(-1);return [url,b.acc,b.amt]}),['/ledger/add',id,1234]);
  }
  await p.evaluate(()=>{D.ledger.rows=D.ledger.rows.filter(e=>e.id<=5);V.la=2;K.lad()});
  assert.equal(await p.evaluate(()=>V.sh.acc),1);
  await p.evaluate(()=>{shut();calls=[];billSheet(2)});
  await p.selectOption('#abd','10');
  for(const invalid of ['zz','4w','61','-1','']){
   await p.fill('#adn',invalid);await p.click('[data-k=abls]');
   assert((await p.innerText('#se')).length);
   assert.equal(await p.evaluate(()=>calls.length),0);
  }
  await p.selectOption('#adm','date');
  for(const invalid of ['0','32','1x']){
   await p.fill('#adn',invalid);await p.click('[data-k=abls]');
   assert((await p.innerText('#se')).length);
   assert.equal(await p.evaluate(()=>calls.length),0);
  }
  for(const [mode,day] of [['date',31],['days',0],['days',60]]){
   await p.evaluate(()=>billSheet(2));
   await p.selectOption('#abd','10');await p.selectOption('#adm',mode);
   await p.fill('#adn',String(day));await p.click('[data-k=abls]');
   assert.deepEqual(await p.evaluate(()=>{const [url,b]=calls.at(-1);return [url,b.dmode,b.dval]}),['/ledger/acc',mode,day]);
  }
  // The due filter applies to transaction counts. Balances still include repayments.
  const summary=await p.evaluate(()=>{V.tab='s';render();return document.querySelector('.sumb').innerText});
  assert(summary.includes('entries with a due date'));
  assert.match(summary,/Khatabook[\s\S]*?1 transaction\b[\s\S]*?₹50\.25/i);
  assert.match(summary,/Ledger[\s\S]*?1 transaction\b[\s\S]*?₹75\.12/i);
  assert(!summary.includes('₹99,999'));
  for(const mode of ['copy','move']){
   await p.evaluate(mode=>{calls=[];xSheet(D.entries[0],mode)},mode);
   const preview=await p.innerText('#ov');
   assert(preview.includes('Store')&&preview.includes('2099'));
   const actions=await p.evaluate(async()=>{
    const b=document.querySelector('[data-k=xt]');
    await Promise.all([K.xt(b),K.xt(b)]);return calls;
   });
   assert.deepEqual(actions[0],['/entry',{phone:'9000000002',name:'PartyB',amt:5025,dir:'g',note:'DueRow',date:'2026-09-01',kh:'Store',due:'2099-05-01'}]);
   assert.equal(actions.length,mode==='move'?2:1);
   if(mode==='move')assert.deepEqual(actions[1],['/entry/act',{id:1,act:'delete'}]);
  }
  // With the real library, keep all generated PDF bytes in memory.
  if(pdfFile)await p.addScriptTag({content:fs.readFileSync(pdfFile,'utf8')});
  const pdf=await p.evaluate(async real=>{
   const recorded=[];
   if(!real){
    // A recording document exercises scope and balance logic without any network dependency.
    window.jspdf={jsPDF:class {
     setFont(){} setFontSize(){} setTextColor(){} setFillColor(){} setDrawColor(){}
     roundedRect(){} rect(){} circle(){} line(){} addImage(){} setLineWidth(){}
     getTextWidth(t){return t.length} text(t){recorded.push(t)}
     getNumberOfPages(){return 1} setPage(){} addPage(){}
     output(){const out=recorded.join('\n');recorded.length=0;return new Blob([out])}
    }};
   }
   const statement=async ledger=>{
    const {blob}=ledger?await mkLPdf():await mkPdf(D.links[0]);
    const text=await blob.text();
    if(real&&!text.startsWith('%PDF-'))throw Error('Expected PDF bytes');
    return text;
   };
   V.kh='Store';V.khp=1;V.f={k:'due'};
   const dueKhata=await statement(false),dueLedger=await statement(true);
   V.f={k:'all'};
   const fullKhata=await statement(false),fullLedger=await statement(true);
   V.f={k:'cus',a:'2026-09-01',b:'2026-09-01'};
   const creditOnly=await statement(true);
   V.f={k:'cus',a:'2026-09-03',b:'2026-09-04'};
   const late=await statement(true);
   return {dueKhata,dueLedger,fullKhata,fullLedger,creditOnly,late};
  },!!pdfFile);
  for(const name of ['dueKhata','dueLedger'])assert(pdf[name].includes('Entries with a due date'));
  for(const name of ['dueKhata','fullKhata']){
   assert(pdf[name].includes('DueRow')&&pdf[name].includes('Store'));
   assert(!/PendingRow|OtherRow/.test(pdf[name]));
  }
  assert(!/NoDue|Pay to UPI ID/.test(pdf.dueKhata));
  assert(pdf.dueKhata.includes('Selected net')&&pdf.dueKhata.includes('Rs. 50.25'));
  assert(pdf.fullKhata.includes('Rs. 30.25')&&pdf.fullKhata.includes('NoDue'));
  assert(pdf.dueLedger.includes('Rs. 75.12')&&!/Opening balance\b|Card \/ loan|Rs. 10.05/.test(pdf.dueLedger));
  assert(pdf.fullLedger.includes('Rs. 1,065.07')&&pdf.fullLedger.includes('Card / loan out Rs. 250.00'));
  assert(pdf.fullLedger.includes('Card / loan in Rs. 5.00')&&!pdf.fullLedger.includes('Rs. 999.99'));
  assert(pdf.creditOnly.includes('Rs. 1,000.00')&&pdf.creditOnly.includes('Rs. 0.00')&&pdf.creditOnly.includes('Card / loan out Rs. 250.00'));
  assert(pdf.late.includes('Rs. 1,075.12')&&pdf.late.includes('Rs. 1,065.07'));
  // Exercise the mobile sheet and the actual ledger and net worth renderers.
  await p.evaluate(()=>{
   if(!document.querySelector('#ov').hidden)shut();
   calls=[];V.pid=0;V.f={k:'all'};V.tab='l';D.entries=[];D.expenses=true;
   D.ledger={open:4374998,set:1,accts:[
    {id:1,name:'Slice Saving Account',kind:'b',ob:8988,isdef:1},
    {id:2,name:'Card',kind:'c',ob:-122530}],
    rows:[{id:1,amt:4343107,acc:0,dir:'o',note:'Previous',d:tod()}]};
   render();
  });
  const totals=()=>p.evaluate(()=>[accBals()[1],lbal(),ledgerView().includes(fmt(4343107+(40879-lbal()))),
   sumView().includes(sfmt(lbal()-122530)),LG().rows.filter(e=>e.expense).reduce((n,e)=>n+e.amt,0),D.entries.length]);
  assert.deepEqual(await totals(),[8988,40879,true,true,0,0]);
  // Compare actual layout at phone widths without hard-coding theme dimensions.
  const geometry=()=>p.evaluate(()=>['.sum','.sum .box','.sum .sun','.sr'].map(selector=>{
   const el=document.querySelector(selector),{x,y,width,height}=el.getBoundingClientRect(),s=getComputedStyle(el);
   return [x,y,width,height,s.padding,s.margin,s.borderRadius,s.boxShadow,s.font];
  }));
  for(const width of [320,360,430,390]){
   await p.setViewportSize({width,height:844});
   await p.click('.nav [data-v=l]');
   const reference=await geometry();
   await p.click('.nav [data-v=x]');
   assert.deepEqual(await geometry(),reference);
   assert.equal(await p.locator('#expMonth').count(),0);
  }
  await p.click('[data-k=expAdd]');
  await p.fill('#ea','5');
  await p.fill('#en','Chai');
  assert.match(await p.innerText('#expBalance'),/84\.88/);
  await p.click('[data-k=expSave]');
  assert.deepEqual(await totals(),[8488,40379,true,true,500,0]);
  await p.click('[data-k=expFilter]');
  await p.selectOption('#expCategory','Travel');
  await p.click('[data-k=expApply]');
  assert.match(await p.innerText('#expenseRows'),/No expenses/);
  await p.click('[data-k=expDates]');
  await p.click('#ov [data-k=expClear]');
  await p.fill('[data-exp=query]','Coffee');
  assert.match(await p.innerText('#expenseRows'),/No expenses/);
  await p.fill('[data-exp=query]','Chai');
  await p.click('[data-k=expEdit]');
  await p.click('[data-k=expRemove]');
  assert.deepEqual(await totals(),[8488,40379,true,true,0,0]);
  await p.click('.nav [data-v=l]');
  await p.locator('[data-k=leo]').filter({hasText:'Chai'}).click();
  await p.click('[data-k=ldi]');
  assert.equal(await p.isVisible('[data-k=expCopy]'),false);
  await p.click('[data-k=ldo]');
  await p.click('[data-k=expCopy]');
  assert(await p.isDisabled('#ea'));
  await p.selectOption('#expCat','');
  await p.fill('#expCustom','Tea');
  await p.click('[data-k=expSave]');
  assert.deepEqual(await totals(),[8488,40379,true,true,500,0]);
  assert.deepEqual(await p.evaluate(()=>calls.map(c=>c[0])),['/ledger/add','/ledger/expense','/ledger/expense']);
  await p.click('.nav [data-v=x]');
  await p.click('[data-k=expEdit]');
  await p.fill('#ea','7.50');
  await p.click('[data-k=expSave]');
  assert.deepEqual(await totals(),[8238,40129,true,true,750,0]);
  await p.click('[data-k=expEdit]');
  await p.click('[data-k=ldl]');
  await p.click('[data-c="0"]');
  assert.deepEqual(await totals(),[8238,40129,true,true,750,0]);
  await p.click('[data-k=ldl]');
  for(let i=0;i<3;i++)await p.click('[data-c="1"]');
  assert.deepEqual(await totals(),[8988,40879,true,true,0,0]);
  assert.deepEqual(errors,[]);
  console.log('Account, billing, copy, summary and statement tests passed ('+(pdfFile?'jsPDF':'recording fixture')+')');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
