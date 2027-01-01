// Synthetic Chromium only. Run from the repository root.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const p=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',timezoneId:'Asia/Kolkata',reducedMotion:'reduce'});
  await p.route('**/*',r=>r.request().url()==='http://localhost/index.html'?r.fulfill({path:'index.html'}):r.abort());
  p.setDefaultTimeout(5000);
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-28T09:00Z'));
  await p.goto('http://localhost/index.html');if(await p.isVisible('#in'))await p.click('#in');
  await p.evaluate(()=>{
   A={name:'Test owner',phone:'9000000000',token:'isolated'};
   V.tab='l';V.f={k:'all'};V.lt='all';V.lq='';V.expFilters={};
   D={rev:1,lv:1,me:{phone:A.phone},links:[],entries:[],income:true,expenses:true,notes:[],krs:[],kds:[],ors:[],
    ledger:{set:1,open:0,accts:[{id:1,kind:'b',name:'Savings',ob:60000,od:'2026-12-28'}],rows:[]}};
   R=1;
   window.seedRows=n=>{D.ledger.rows=Array.from({length:n},(_,i)=>({id:i+1,d:tod(),acc:1,note:'Tea '+(i+1),amt:101,dir:'o',expense:'Food'}));render()};
   seedRows(101);
  });
  assert.equal(await p.locator('.ledger-page:first-child .row').count(),50);
  await p.locator('.ledger-pages').evaluate(el=>el.scrollTop=el.scrollHeight);
  await p.waitForFunction(()=>document.querySelector('.ledger-page:last-child .row'));
  assert.equal(await p.locator('.ledger-page:last-child [data-id="1"]').count(),1);
  await p.fill('#lq','Tea 101');
  await p.waitForFunction(()=>document.querySelectorAll('[data-k=leo]').length===1);
  assert.equal(await p.locator('[data-k=leo]').count(),1);
  assert.match(await p.innerText('#app'),/Filtered Total.*-₹1.01/);
  const check=await p.evaluate(()=>{
   V.lq='';seedRows(0);
   const out=[];
   for(const b of ['2026-01-31','2026-12-27','2026-12-28']){
    V.f={k:'cus',a:'2026-01-01',b};
    for(const view of [ledgerView,sumView]){
     const div=document.createElement('div');div.innerHTML=view();out.push(div.querySelector('.sum>b').textContent);
    }
   }
   V.f={k:'all'};
   return [out,rng({k:'week'}),rng({k:'w7'})];
  });
  assert.deepEqual(check,[['₹0.00','₹0.00','₹0.00','₹0.00','₹600.00','₹600.00'],['2026-12-28','2027-01-03'],['2026-12-22','2026-12-28']]);
  await p.evaluate(()=>{seedRows(3);lSheet('o')});
  await p.fill('#ea','5');await p.fill('#en','   ');await p.click('[data-k=lsv]');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'en');
  assert.equal(await p.getAttribute('#en','aria-invalid'),'true');
  await p.fill('#en','Food');await p.evaluate(()=>{document.querySelector('#ed').value='2026-12-29'});await p.click('[data-k=lsv]');
  assert.equal(await p.getAttribute('#ed','aria-invalid'),'true');
  await p.evaluate(()=>{hideSheet();V.tab='x';render();expenseFilters(false)});
  assert.equal(await p.locator('.expPeriods').count(),0);
  await p.evaluate(()=>{hideSheet();expenseFilters(true)});
  assert.equal(await p.locator('#expType').count(),0);
  await p.evaluate(()=>hideSheet());
  for(const width of [320,360,390,430]){
   await p.setViewportSize({width,height:844});
   for(const screen of ['Accounts','Summary','Expenses','Dates','Delete','Opening','Privacy','History','Offline']){
    await p.evaluate(screen=>{
     hideSheet();document.querySelectorAll('.cfo').forEach(e=>e.remove());networkLost=false;
     V.tab=({Accounts:'a',Summary:'s',Expenses:'x',Dates:'x',Opening:'a'})[screen]||'l';
     V.expFilters=screen==='Expenses'?{query:'Tea 2'}:{};render();
     if(screen==='Dates')expenseFilters(true);
     if(screen==='Delete'){lSheet('o',D.ledger.rows[0]);K.ldl()}
     if(screen==='Opening')accSheet(1);
     if(screen==='Privacy'){profile();$('#notifyMode').scrollIntoView({block:'center'})}
     if(screen==='Offline'){LSY=Date.now();networkLost=true;connectionNotice()}
     if(screen==='History'){
      // An illustrative synthetic receipt exercises the actual edit renderer.
      const old=api;
      api=async()=>({history:[{prior:'{"amt":500}',current:'{"amt":101}',at:Date.now(),editor:'You'}]});
      return K.edits({dataset:{id:1,shared:0}}).finally(()=>{api=old});
     }
    },screen);
    await p.waitForTimeout(75);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),screen+width);
    const small=await p.evaluate(()=>Array.from(document.querySelectorAll('button,[role=button],input,select,summary,a[href]')).filter(el=>{
     const r=el.getBoundingClientRect();
     return r.width&&r.height&&r.bottom>0&&r.top<innerHeight&&(r.width<23.9||r.height<23.9)&&getComputedStyle(el).visibility==='visible';
    }).map(el=>el.dataset.k||el.id||el.className));
    assert.deepEqual(small,[],screen+' at '+width);

    if(process.env.BK_SHOTS)await p.screenshot({path:process.env.BK_SHOTS+'/'+screen+width+'.png',animations:'disabled',caret:'hide'});
   }
  }
  const delta=await p.evaluate(async()=>{
   hideSheet();networkLost=false;D.cursor=10;R=D.rev=1;
   const base=structuredClone(D),old=api;
   const changes=[{seq:11,lid:1},{seq:12,lid:3},{seq:13,lid:4}];
   const patch={...base,rev:2,lv:2,cursor:13,patch:{base:10,changes,count:3},ledger:{...base.ledger,rows:[{...base.ledger.rows[0],amt:5},{...base.ledger.rows[0],id:4}]}};
   api=async()=>patch;await sync();
   const rows=D.ledger.rows.map(e=>[e.id,e.amt]);let calls=0;
   api=async()=>++calls===1?{...patch,patch:{base:13,count:2,changes:[]},cursor:17}:{...base,rev:3};
   await sync();api=old;
   return [rows,calls,R];
  });
  assert.deepEqual(delta,[[[1,5],[2,101],[4,101]],2,3]);
  const proof=await p.evaluate(async()=>{
   // Capture jsPDF draw calls so the count is independent of the DOM window.
   const recorded=[];
   window.jspdf={jsPDF:class{
    setFont(){} setFontSize(){} setTextColor(){} setFillColor(){} setDrawColor(){}
    roundedRect(){} rect(){} circle(){} line(){} addImage(){} setLineWidth(){}
    getTextWidth(t){return t.length} text(t){recorded.push(t)}
    getNumberOfPages(){return 1} setPage(){} addPage(){}
    output(){const out=recorded.join('\n');recorded.length=0;return new Blob([out])}
   }};
   seedRows(251);
   // Count transaction labels only. The Period header now repeats the search term.
   const count=async doc=>(await (await doc).blob.text()).split('\n').filter(line=>!line.startsWith('Period: ')&&/Tea \d+/.test(line)).length;
   const out=[await count(mkLPdf())];
   V.lq='Tea 25';out.push(await count(mkLPdf()));
   V.lt='i';out.push(await count(mkLPdf()));
   V.lt='all';V.lq='';V.pid=1;V.pq='';V.tab='k';
   const l={id:1,n:'Shop',ph:'9000000001',hideUpi:1};
   D.links=[l];D.me.upi='private@bank';
   D.entries=D.ledger.rows.map(({id,amt,note,d})=>({id,amt,note,d,dir:'g',st:'a',mine:true,link:1}));
   render();out.push(document.querySelectorAll('.ledger-page:first-child .row').length);
   const statement=await (await mkPdf(l)).blob.text();
   out.push((statement.match(/Tea \d+/g)||[]).length,statement.includes('private@bank'));
   V.pq='Tea 25';out.push(await count(mkPdf(l)));
   return out;
  });
  assert.deepEqual(proof,[251,3,0,50,251,false,3]);
  const more=await p.evaluate(()=>{
   V.f={k:'all'};V.tab='l';seedRows(101);dateMenu();
   const hasDue=!!document.querySelector('[data-k=dfo][data-v=due]');
   hideSheet();lMenu();const menu=!!document.querySelector('[data-k=dfo][data-v=due]');hideSheet();
   const row=D.ledger.rows[0],accounts={1:'Bank'},match=q=>ledgerMatch(row,q,accounts,dt);
   const old=match('tea');row.note='Fuel';row.amt=202;accounts[1]='Wallet';
   const changed=[match('tea'),match('wallet'),match('2.02')];
   const pending=deletePreview([{...row,pend:1}]).includes('no balance change');
   lSheet('o');$('#ea').value='1';$('#en').value='\u200b';
   const rejected=!validatePosting()&&document.activeElement.id==='en';
   hideSheet();return [hasDue,menu,old,...changed,pending,rejected];
  });
  assert.deepEqual(more,[false,true,true,false,true,true,true,true]);
  const targets=await p.evaluate(async()=>{
   hideSheet();V.pid=0;V.f={k:'all'};V.lq='';V.tab='l';V.lt='all';
   seedRows(151);const source=D.ledger.rows.slice().reverse(),g=D.ledger;
   const total=source.length*101,old=api;
   D.cursor=77;D.pendingOwner='fixture';
   g.pages=[{acc:1,n:151,size:151,i:0,o:total,tags:151,spent:total,income:0}];
   g.rows=source.slice(0,50);
   const calls=[];
   api=async(p,b)=>{
    if(p==='/ledger/categories')return {categories:[{id:1,dir:'o',expense:'Old category'}]};
    if(p!=='/ledger/page')throw Error(p);
    const i=source.findIndex(r=>r.id===b.after.id)+1;
    calls.push(i);
    return {lv:D.lv,cursor:D.cursor,rows:source.slice(i,i+50)};
   };
   try{
    render();await new Promise(r=>setTimeout(r,130));
    if(calls.length)throw Error('Unexpected startup fetch');
    const before=accBals()[1],first=sumView(),list=document.querySelector('.ledger-pages');
    list.scrollTop=list.scrollHeight;
    for(let i=0;i<50&&g.rows.length<100;i++)await new Promise(r=>setTimeout(r,25));
    const next=g.rows.length;
    V.tab='x';await K.expAdd();
    if(!document.querySelector('#expCat')?.textContent.includes('Old category'))throw Error('Category outside first page');
    V.tab='l';hideSheet();
    await ensureHistory();
    return [calls,next,before,accBals()[1],first===sumView(),new Set(g.rows.map(r=>r.id)).size];
   }finally{api=old;delete D.pendingOwner}
  });
  assert.deepEqual(targets,[[50,100,150],100,44749,44749,true,151]);
  const retry=await p.evaluate(async()=>{
   const ids=[],before=api0,read=sync,priorAsk=ask;
   try{
    D.receipts=true;ask=()=>true;sync=async()=>{};
    api0=async(path,body)=>{ids.push(body.operationId);if(ids.length===1)throw Error('interrupted');return {ok:1}};
    await api('/ledger/add',{amt:101,note:'Test'},true).catch(()=>{});
    if(!$('#writeState')?.textContent.includes('Retry'))throw Error('Missing recovery');
    await K.retryWrite();
    return [ids.length,!!ids[0]&&ids[0]===ids[1],!!$('#writeState')];
   }finally{api0=before;sync=read;ask=priorAsk}
  });
  assert.deepEqual(retry,[2,true,false]);
  assert.deepEqual(errors,[]);
  console.log('50-row boundaries, dates, notes, two filter sheets, 36 mobile layouts, incremental merge and fallback passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
