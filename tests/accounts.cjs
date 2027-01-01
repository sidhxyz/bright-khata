// Offline fixtures. Run with optional JSPDF_FILE pointing to the pinned CDN library.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const pdfFile=process.env.JSPDF_FILE;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  const choose=async(id,value)=>{
   const index=await p.locator(id).evaluate((select,v)=>[...select.options].findIndex(o=>typeof v==='string'?o.value===v:o.label===v.label),value);
   assert(index>=0);
   await p.click(id+'Toggle');
   await p.locator(id+'List button').nth(index).click();
   assert.equal(await p.locator(id).evaluate(select=>select.selectedIndex),index);
  };
  const approve=async()=>{
   const button=p.locator('.review [data-c="1"]');
   for(let i=0;i<3;i++){
    if(i)await p.waitForTimeout(480);
    await button.click();
   }
  };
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
   const realAsk=ask;ask=(m,t,l)=>l==='Remove'?realAsk(m,t,l):true;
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
    ledger:{open:100000,od:'2026-08-31',set:1,rows:[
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
   await p.fill('#en','Fixture payment');
   await p.click('[data-k=lsv]');
   assert.deepEqual(await p.evaluate(()=>{const [url,b]=calls.at(-1);return [url,b.acc,b.amt]}),['/ledger/add',id,1234]);
  }
  await p.evaluate(()=>{D.ledger.rows=D.ledger.rows.filter(e=>e.id<=5);V.la=2;K.lad()});
  assert.equal(await p.evaluate(()=>V.sh.acc),1);
  await p.evaluate(()=>{shut();calls=[];billSheet(2)});
  await choose('#abd','10');
  for(const invalid of ['zz','4w','61','-1','']){
   await p.fill('#adn',invalid);await p.click('[data-k=abls]');
   assert((await p.innerText('#se')).length);
   assert.equal(await p.evaluate(()=>calls.length),0);
  }
  await choose('#adm','date');
  for(const invalid of ['0','32','1x']){
   await p.fill('#adn',invalid);await p.click('[data-k=abls]');
   assert((await p.innerText('#se')).length);
   assert.equal(await p.evaluate(()=>calls.length),0);
  }
  for(const [mode,day] of [['date',31],['days',0],['days',60]]){
   await p.evaluate(()=>billSheet(2));
   await choose('#abd','10');await choose('#adm',mode);
   await p.fill('#adn',String(day));await p.click('[data-k=abls]');
   assert.deepEqual(await p.evaluate(()=>{const [url,b]=calls.at(-1);return [url,b.dmode,b.dval]}),['/ledger/acc',mode,day]);
  }
  // The due filter applies to transaction counts. Balances still include repayments.
  const summary=await p.evaluate(()=>{V.tab='s';render();return document.querySelector('.sumb').innerText});
  assert(summary.includes('entries with a due date'));
  assert.match(summary,/Khatabook[\s\S]*?1 transaction\b[\s\S]*?₹50\.25/i);
  assert.match(summary,/Ledger[\s\S]*?1 transaction\b[\s\S]*?₹75\.12/i);
  assert(!summary.includes('₹99,999'));
  {
   const mode='copy';
   await p.evaluate(mode=>{calls=[];xSheet(D.entries[0],mode)},mode);
   const preview=await p.innerText('#ov');
   assert(preview.includes('Store')&&preview.includes('2099'));
   const actions=await p.evaluate(async()=>{
    const b=document.querySelector('[data-k=xt]');
    await Promise.all([K.xt(b),K.xt(b)]);return calls;
   });
   {
    assert.match(actions[0][1].operationId,/^[a-f0-9-]{36}$/);
    assert.deepEqual(actions[0],['/entry/party-copy',{sourceId:1,operationId:actions[0][1].operationId,phone:'9000000002',name:'PartyB',amt:5025,dir:'g',note:'DueRow',date:'2026-09-01',kh:'Store',due:'2099-05-01'}]);
   }
   assert.equal(actions.length,1);
   assert.equal(await p.evaluate(()=>!!(K.xm||K.xkm)),false);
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
  assert(pdf.fullLedger.includes('Card / loan in Rs. 5.00'));
  const [posted,pending]=pdf.fullLedger.split('Needs Account - excluded from posted balances');
  assert(!posted.includes('Rs. 999.99')&&pending.includes('Pending Money Out: Rs. 999.99'));
  assert(!pdf.dueLedger.includes('Unposted'));
  assert(pdf.creditOnly.includes('Rs. 1,000.00')&&pdf.creditOnly.includes('Rs. 0.00')&&pdf.creditOnly.includes('Card / loan out Rs. 250.00'));
  assert(pdf.late.includes('Rs. 1,075.12')&&pdf.late.includes('Rs. 1,065.07'));
  // Savings uses only classified money. Copying is metadata-only.
  await p.evaluate(()=>{
   shut();calls=[];D.income=D.expenses=true;V.tab='x';V.expFilters={};
   D.ledger={open:0,set:1,accts:[{id:1,name:'Bank',kind:'b',ob:8988,isdef:1}],rows:[
    {id:1,acc:1,dir:'o',amt:500,expense:'Food',note:'Chai',d:tod()},
    {id:2,acc:1,dir:'i',amt:1000,note:'Tip',d:tod()}]};
   render();
  });
  const savings=()=>p.evaluate(()=>[accBals()[1],$('.sum>b').textContent,LG().rows.length]);
  assert.deepEqual(await savings(),[9488,'-₹5.00',2]);
  await p.evaluate(()=>lSheet('i',LG().rows[1]));
  await p.click('[data-k="expCopy"]');
  await choose('#expCat',{label:'Gift'});
  await p.click('[data-k="expSave"]');
  assert.deepEqual(await savings(),[9488,'₹5.00',2]);
  await p.click('[data-k="expAdd"]');
  await p.fill('#ea','20');
  await p.click('[data-k="expKind"][data-v="i"]');
  assert((await p.innerText('#expBalance')).includes('₹114.88'));
  await choose('#expCat','');
  await p.fill('#expCustom','Consulting');await p.fill('#en','Consulting');
  await p.click('[data-k="expSave"]');
  assert.deepEqual(await savings(),[11488,'₹25.00',3]);
  assert.deepEqual(await p.evaluate(()=>calls.map(([path,b])=>[path,b.dir,b.expense])),
    [['/ledger/expense','i','Gift'],['/ledger/add','i','Consulting']]);
  await p.fill('#expSearch','consulting');
  assert.equal(await p.locator('[data-k="expEdit"]').count(),1);
  {
  // Monday in Kolkata while still Sunday in UTC.
  await p.clock.setFixedTime(new Date('2026-12-27T18:31:00Z'));
  await p.evaluate(()=>{
   shut();V.tab='x';V.expFilters={};D.income=D.expenses=true;calls=[];
   D.ledger={open:0,set:1,accts:[{id:1,name:'Savings Account',kind:'b',ob:100000,isdef:1}],rows:[
    {id:1,acc:1,dir:'o',amt:6500,expense:'Food',note:'Breakfast',d:'2026-12-28'},
    {id:2,acc:1,dir:'i',amt:1,expense:'Interest',note:'Savings interest',d:'2026-12-28'},
    {id:3,acc:1,dir:'o',amt:10100,expense:'Travel',note:'Bus ticket',d:'2026-11-13'}]};
   render();
  });
  const act=k=>p.click('[data-k="'+k+'"]');
  const period=v=>p.click('[data-k="expPeriod"][data-v="'+v+'"]');
  const totals=()=>p.evaluate(()=>[...Array.from(document.querySelectorAll('.sum b'),e=>e.textContent),document.querySelectorAll('[data-k="expEdit"]').length]);
  const all=['-₹165.99','₹0.01','₹166.00',3],dec=['-₹64.99','₹0.01','₹65.00',2];
  assert.equal(await p.evaluate(()=>expToday()),'2026-12-28');
  assert.deepEqual(await totals(),all);
  assert.equal(await p.innerText('[data-k="expEdit"][data-id="3"] .g small:first-of-type'),'13 Nov 2026');
  await p.fill('#expSearch','28/12/2026');
  assert.deepEqual(await totals(),[...all.slice(0,3),2]);
  assert.match(await p.innerText('#app'),/Filtered Total.*-₹64.99/);
  await p.fill('#expSearch','');
  for(const value of ['today','week','month','last','custom','all']){
   await act('expDates');await period(value);
   if(value==='custom'){
    for(const [field,day] of [['from','01'],['to','31']]){await p.click('[data-exp='+field+'] + .fieldDate');await p.click('[data-stamp="2026-12-'+day+'"]')}
   }
   await act('expApply');
   assert.deepEqual(await totals(),value==='last'?['-₹101.00','₹0.00','₹101.00',1]:value==='all'?all:dec);
  }
  await act('expFilter');await choose('#expCategory',{label:'Food'});await act('expApply');
  assert.deepEqual(await totals(),[...all.slice(0,3),1]);assert.match(await p.innerText('#app'),/Filtered Total.*-₹65.00/);
  await p.fill('#expSearch','bus');assert.deepEqual(await totals(),[...all.slice(0,3),0]);assert.match(await p.innerText('#app'),/Filtered Total.*₹0.00/);
  await act('expClear');
  const beforeRemoval=()=>p.evaluate(()=>[accBals()[1],lbal(),LG().rows.map(({expense,...row})=>row)]);
  const originalLedger=await beforeRemoval();
  for(const id of [1,2]){
   await p.click('[data-k="expEdit"][data-id="'+id+'"]');
   assert.equal(await p.locator('#ov [data-k="ldl"]').count(),0);
   assert.equal(await p.locator('#ed').getAttribute('type'),'date');
   assert.equal(await p.locator('#ov .expDate').getAttribute('data-display'),'28 Dec 2026');
   assert.equal(await p.innerText('.expHint'),'Remove keeps the Ledger entry and balances unchanged.');
   const [save,remove]=await p.locator('.expEditActions button').evaluateAll(list=>list.map(el=>el.getBoundingClientRect().toJSON()));
   assert(save.width===remove.width&&save.y===remove.y);
   await act('expRemove');await approve();assert.deepEqual(await beforeRemoval(),originalLedger);
   assert.deepEqual(await p.evaluate(()=>calls.at(-1).slice(0,2).map((x,i)=>i?x.expense:x)),['/ledger/expense',null]);
  }
  await p.evaluate(()=>lSheet('o',LG().rows[0]));
  assert(await p.isVisible('#ov [data-k="ldl"]'));
   assert.deepEqual(errors,[]);
  }
  {
   await p.evaluate(()=>{
    shut();V.tab='l';V.f={k:'all'};V.expFilters={};V.lq='';V.lt='all';D.income=D.expenses=true;calls=[];
    D.ledger={open:0,set:1,accts:[{id:2,name:'HDFC Credit Card',kind:'c',ob:-100000}],rows:[
     {id:91,dir:'i',amt:101,acc:2,cat:'',note:'Cashback',d:'2026-12-28'}]};
    render();
   });
   const clickCard=k=>p.click('#ov [data-k="'+k+'"]');
   const financialState=()=>p.evaluate(()=>[LG().rows.length,accBals(),lbal(),oweAmt(-100000,accBals()[2]),sumView()]);
   const original=await financialState();
   assert.equal(original[3],99899);
   await p.click('[data-k="leo"][data-id="91"]');
   const buttons=await p.locator('#ov .expActions [data-k]').evaluateAll(nodes=>nodes.map(n=>[n.dataset.k,n.offsetTop,!!n.querySelector('svg')]));
   assert.deepEqual(buttons.map(b=>b[0]),['lcp','expCopy']);
   assert(buttons.every(b=>b[1]===buttons[0][1]&&b[2]));
   await clickCard('expCopy');
   await choose('#expCat',{label:'Cashback'});
   assert.deepEqual(await p.evaluate(()=>['ea','en','ed','expCat'].map(id=>document.getElementById(id).value)),['1.01','Cashback','2026-12-28','Cashback']);
   assert((await p.innerText('#ov')).includes('HDFC Credit Card'));
   await clickCard('expSave');
   assert((await p.innerText('.cfo')).includes('Income, Expenses and Savings'));
   await p.click('.cfo [data-c="0"]');
   assert.equal(await p.evaluate(()=>calls.length),0);
   await clickCard('expSave');
   await p.click('.cfo [data-c="1"]');
   assert.equal(await p.evaluate(()=>calls[0][1].confirmed),true);
   assert.deepEqual(await financialState(),original);
   await p.click('[data-k="leo"][data-id="91"]');
   assert.equal(await p.locator('#ov [data-k="expCopy"]').count(),0);
   assert((await p.innerText('#ov')).includes('Added to Expenses'));
   await p.evaluate(()=>{shut();V.tab='x';render()});
   assert.equal(await p.innerText('.sum .okb b'),'₹1.01');
   await p.click('[data-k="expEdit"][data-id="91"]');
   assert((await p.innerText('#ldd')).includes('HDFC Credit Card'));
   await clickCard('expRemove');await approve();
   assert.deepEqual(await financialState(),original);
   assert.deepEqual(await p.evaluate(()=>calls.map(([path,b])=>[path,b.expense])),[['/ledger/expense','Cashback'],['/ledger/expense',null]]);
   assert.deepEqual(await p.evaluate(()=>['Rewards','Credit card payment','Cashback reversal','Loan repayment'].map(note=>expenseEligible({...LG().rows[0],note}))),[true,true,true,true]);
   for(const dir of ['i','o']){
    await p.evaluate(dir=>{
     V.tab='l';calls=[];V.expFilters={};
     const row=LG().rows[0];
     Object.assign(row,{dir,cat:'Transfer',transfer_id:'pair',note:'Card repayment',expense:null});
     D.ledger.rows[1]={...row,id:92,dir:dir==='i'?'o':'i',acc:3};
     LG().accts[1]={id:3,name:'Second card',kind:'c',ob:-20000};
     render();
    },dir);
    const initial=await financialState();
    await p.click('[data-k="leo"][data-id="91"]');
    await clickCard('expCopy');await clickCard('expSave');
    assert((await p.innerText('.cfo')).includes('internal transfer'));
    await p.click('.cfo [data-c="1"]');
    await p.click('[data-k="leo"][data-id="92"]');
    await clickCard('expCopy');await clickCard('expSave');
    assert((await p.innerText('#se')).includes('other side'));
    await p.evaluate(()=>{shut();V.tab='x';render()});
    assert.equal(await p.locator('[data-k="expEdit"]').count(),1);
    assert.equal(await p.innerText(dir==='i'?'.sum .okb b':'.sum .badb b'),'₹1.01');
    await p.click('[data-k="expEdit"]');
    await choose('#expCat',{label:'Others'});
    await clickCard('expSave');
    await p.click('[data-k="expEdit"]');
    await clickCard('expRemove');await approve();
    assert.deepEqual(await financialState(),initial);
    assert.deepEqual(await p.evaluate(()=>calls.map(x=>x[0])),Array(3).fill('/ledger/expense'));
    await p.evaluate(()=>{const e=LG().rows[0];e.transfer_id=null;olderTransfer(e)});
    assert(await p.isVisible('#ov [data-k="legacyCopy"]'));
    await clickCard('expCopy');assert(await p.isVisible('#expCatToggle'));
    await p.evaluate(()=>shut());
   }
  }
  for(const [stamp,day] of [
   ['2024-02-28T18:30:00Z','2024-02-29'],['2024-02-29T18:29:59Z','2024-02-29'],
   ['2024-02-29T18:30:00Z','2024-03-01'],['2026-12-31T18:30:00Z','2027-01-01']]){
   await p.clock.setFixedTime(new Date(stamp));
   assert.deepEqual(await p.evaluate(()=>[tod(),expToday(),rng({k:'today'})[0]]),[day,day,day]);
  }
  assert.deepEqual(await p.evaluate(()=>[rng({k:'w7'}),expRange({period:'week'})]),
   [['2026-12-26','2027-01-01'],['2026-12-28','2027-01-03']]);
  const historical=await p.evaluate(async real=>{
   const out=[];
   D.entries=[];D.ledger={open:60000,set:1,od:'2026-12-28',accts:[],rows:[]};
   const sums=fn=>{
    const box=document.createElement('div');box.innerHTML=fn();
    return [...box.querySelectorAll('.sum b')].map(x=>x.textContent);
   };
   for(const end of ['2026-01-31','2026-12-27','2026-12-28']){
    V.f={k:'cus',a:'2026-01-01',b:end};
    const text=await(await mkLPdf()).blob.text();
    out.push([sums(sumView)[0],sums(ledgerView)[0],real||text.includes(end<'2026-12-28'?'Closing balance\nUnavailable':'Closing balance\nRs. 600.00')]);
   }
   V.f={k:'all'};D.ledger.open=10000;
   D.ledger.accts=[{id:1,kind:'b',name:'Bank',ob:-15000}];
   out.push([sums(sumView)[0],sums(sumView)[1],sums(sumView)[2],sums(acctView)[0],lbal()]);
   return out;
  },!!pdfFile);
  assert.deepEqual(historical,[['Unavailable','Unavailable',true],['Unavailable','Unavailable',true],
   ['₹600.00','₹600.00',true],['-₹50.00','₹100.00','₹150.00','-₹50.00',-5000]]);
  assert.deepEqual(await p.evaluate(()=>{
   const old=D.ledger;
   try{
    D.ledger={open:10000,set:1,od:'2026-12-28',accts:[{id:1,kind:'b',name:'Bank',ob:-15000}],
     rows:[{id:908,dir:'i',amt:2000,acc:0,note:'Test',d:'2026-12-30'}]};
    const row=()=>{const box=document.createElement('div');box.innerHTML=ledgerView();return box.querySelector('.bl').textContent};
    const undated=row();
    if(ledgerView().includes('Estimated balances')||D.ledger.accts[0].od)throw Error('Unexpected estimate or saved date');
    V.f={k:'cus',a:'2026-12-01',b:'2026-12-30'};
    const filtered=document.createElement('div');filtered.innerHTML=ledgerView();
    V.f={k:'all'};
    D.ledger.accts[0].od='2026-12-31';
    const exact=row();
    D.ledger.rows[0].d='2026-12-27';
    const before=row();
    if(!acctView().includes('Cash and other · from 28 Dec 2026'))throw Error('Missing real cash date');
    D.ledger.od='0001-11-29';
    if(!acctView().includes('Cash and other</small>')||ledgerView().includes('As on 29 Nov 1'))throw Error('Fallback date visible');
    D.ledger.od=null;D.ledger.accts[0].od=null;
    D.ledger.rows[0].d='0001-11-28';const prior=row();
    D.ledger.rows[0].d='0001-11-29';
    return [undated,filtered.querySelector('.sum b').textContent,exact,before,prior,row()];
   }finally{D.ledger=old}
  }),['Bal -₹30.00','-₹30.00','Bal ₹120.00','Before cash opening','Before cash opening','Bal -₹30.00']);
  await p.evaluate(()=>{
   calls=[];D.lv=42;D.ledger.rows=[{id:909,dir:'i',amt:7512,acc:1,note:'Pay',d:'2026-12-28'}];
   lSheet('i',D.ledger.rows[0]);D.lv=43;
  });
  await p.click('#ov [data-k=lsv]');
  assert.deepEqual(await p.evaluate(()=>[calls[0][0],calls[0][1].expectedLv]),['/ledger/revise',42]);
  await p.evaluate(()=>{calls=[];lSheet('i',D.ledger.rows[0])});
  for(const key of ['lcp','lcpp','lcps'])await p.click('#ov [data-k='+key+']');
  assert.deepEqual(await p.evaluate(()=>[calls[0][0],calls[0][1].sourceId]),['/entry/copy',909]);
  await p.evaluate(()=>{
   calls=[];D.lv=45;D.ledger={open:0,set:1,accts:[],rows:[{id:912,dir:'i',amt:5000,d:'2026-12-30',note:'<img src=x>',acc:0,expense:1}]};
   lSheet('i',D.ledger.rows[0]);
  });
  await p.click('#ov [data-k=ldl]');
  const dialog=p.locator('.entryConfirm');
  assert.equal(await dialog.locator('img').count(),0);
  assert.deepEqual(await dialog.locator('.effectRow b').allTextContents(),['−₹50.00','−₹50.00','−₹50.00','₹0.00']);
  assert.match(await dialog.innerText(),/Income/);assert.match(await dialog.innerText(),/Cash balance/);
  await dialog.locator('[data-c="0"]').click();
  assert.deepEqual(await p.evaluate(()=>calls),[]);
  await p.click('#ov [data-k=ldl]');
  await approve();
  assert.deepEqual(await p.evaluate(()=>[calls[0][0],calls[0][1].expectedLv,calls[0][1].id]),['/ledger/del',45,912]);
  assert.deepEqual(errors,[]);
  console.log('Account, billing, copy, summary and statement tests passed ('+(pdfFile?'jsPDF':'recording fixture')+')');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
