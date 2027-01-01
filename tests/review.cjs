const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
const before=process.argv[2]==='before',prefix=before?'before':'after',b=await chromium.launch({executablePath:process.env.CHROMIUM});
try{
const p=await b.newPage({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});p.setDefaultTimeout(5000);p.on('dialog',d=>{errors.push('Unexpected browser dialog');d.dismiss()});
await p.route('**/*',r=>r.request().url()==='http://localhost/admin.html'?r.fulfill({path:'admin.html'}):r.request().url()==='http://localhost/index.html'?r.fulfill({path:before?process.env.BK_BEFORE:'index.html',contentType:'text/html'}):r.abort());
await p.goto('http://localhost/index.html');if(await p.isVisible('#in'))await p.click('#in');
const init=async(n=100)=>p.evaluate(n=>{
 A={phone:'9000000000',name:'Test',token:'fixture'};
 D={rev:2,lv:3,income:true,links:Array.from({length:n},(_,i)=>({id:i+1,ph:String(9100000000+i),n:['Aarav Shah','Aditi Kumar','Anita Verma','Dev Patel','Farah Ali','Isha Jain','Kavya Rao','Neel Mehta'][i]||'Customer '+(i+1),hideUpi:i%3===1})),me:{phone:A.phone,upi:'fixture@test'},entries:[{id:1,d:'2026-09-01',st:'a',link:1,amt:10000,dir:'g',note:'Delivery',mine:true}],ledger:{open:50000,set:1,rows:[{id:1,acc:0,dir:'o',note:'Lunch',amt:12500,d:'2026-09-01',expense:'Food'}],accts:[]}};
 V.tab='l';V.f={k:'all'};window.calls=[];api=async(path,body)=>{calls.push([path,body]);return {ok:1}};sync=async()=>{};render()
},n);
const shot=async name=>{if(!process.env.BK_SHOTS)return;await p.waitForTimeout(340);await p.screenshot({path:process.env.BK_SHOTS+'/'+prefix+'-'+name+'.png'})},reset=()=>p.evaluate(()=>{document.querySelector('.cfo')?.remove();hideSheet()});
await init();for(const tab of 'kxlas'){await p.evaluate(t=>{V.tab=t;render()},tab);await shot(tab)}
await p.evaluate(()=>{V.tab='l';render();lSheet('o',D.ledger.rows[0])});await p.click('[data-k=ldl]');await shot('delete');await p.click('[data-c="0"]');await reset();
await p.evaluate(()=>{V.tab='k';V.pid=1;render();entryView(D.entries[0])});await shot('copy');await reset();
await p.evaluate(()=>{V.pid=0;render();K.upiAccess()});await shot('upi');
await reset();await p.evaluate(()=>{V.tab='x';render();expenseSheet(D.ledger.rows[0])});await shot('category');
if(!before){await p.click('[data-k=expRemove]');await shot('remove');
const action=p.locator('.review [data-c="1"]'),cancel=p.locator('.review [data-c="0"]');
const wait=()=>p.waitForTimeout(490);
async function confirmThree(label,path){
 const box=await action.boundingBox();
 for(let i=1;i<=2;i++){
  await action.click();
  if(label==='Delete')await shot('tap-'+i);
  assert((await action.innerText()).startsWith(label));assert.equal(await p.getAttribute('.cfo','data-step'),String(i));
  assert.deepEqual(await action.boundingBox(),box);
  assert.equal(await p.evaluate(()=>calls.length),0);
  assert.equal(await p.evaluate(()=>LG().rows[0].expense),'Food');
  await wait();
 }
 await action.evaluate(b=>{b.click();b.click()});
 await p.waitForTimeout(100);
 assert.deepEqual(await p.evaluate(()=>calls.map(c=>c[0])),[path]);
}
await confirmThree('Remove','/ledger/expense');
await reset();await init();
await p.evaluate(()=>lSheet('o',LG().rows[0]));
const open=()=>p.click('[data-k=ldl]');
await open();
await action.evaluate(b=>{for(let i=0;i<8;i++)b.click()});
assert.equal(await p.getAttribute('.cfo','data-step'),'1');
await p.keyboard.press('Escape');await open();
assert.equal(await action.innerText(),'Delete Permanently');
await action.click();await p.evaluate(()=>D.lv++);await wait();
assert(await action.isDisabled());await cancel.click();
await p.evaluate(()=>lSheet('o',LG().rows[0]));await open();
await action.click();await p.evaluate(()=>LG().rows[0].amt++);await wait();await action.click();
assert(await action.isDisabled());await cancel.click();
assert.deepEqual(await p.evaluate(()=>calls),[]);
await p.evaluate(()=>lSheet('o',LG().rows[0]));await open();
await confirmThree('Delete','/ledger/del');
for(const n of [100,1000]){
 await reset();await init(n);await p.evaluate(()=>K.upiAccess());
 assert.equal(await p.locator('#upiOptions button').count(),40);
 assert(await p.locator('#upiOptions').evaluate(el=>el.scrollHeight>el.clientHeight&&el.clientHeight<=310));
 const search=p.locator('#upiSearch');
 await p.click('#upiToggle');assert(await p.isHidden('#upiOptions'));
 await p.click('#upiToggle');assert(await p.isVisible('#upiOptions'));
 await search.fill('Unknown');assert.equal(await p.locator('#upiOptions button').count(),0);
 await search.fill('customer '+n);if(n===1000)await shot('upi-search');assert.equal(await p.locator('#upiOptions button').count(),1);
 await search.press('ArrowDown');await p.keyboard.press('Enter');await cancel.click();
 assert.deepEqual(await p.evaluate(()=>calls),[]);
 await p.click('#upiOptions button');await action.click();
 assert.deepEqual(await p.evaluate(()=>calls),[['/profile/visibility',{id:n,visible:false}]]);
 assert.equal(await search.inputValue(),'customer '+n);
 await search.fill('ADITI');assert.match(await p.innerText('#upiOptions'),/Hidden/);
 await p.click('#upiOptions button');await action.click();
 assert.deepEqual(await p.evaluate(()=>calls[1]),['/profile/visibility',{id:2,visible:true}]);
}
await reset();await init();
await p.evaluate(()=>{profile()});await p.click('#notifyModeToggle');
await p.keyboard.press('End');await p.keyboard.press('Enter');
assert.equal(await p.inputValue('#notifyMode'),'hidden');
await reset();await p.evaluate(()=>expenseSheet(LG().rows[0]));
await p.click('#expCatToggle');await shot('choices');
await p.keyboard.press('Escape');assert(await p.isVisible('#expCatToggle'));
await p.click('#expCatToggle');await p.keyboard.press('End');await p.keyboard.press('Enter');
assert(await p.isVisible('#expCustom'));
await reset();await p.evaluate(()=>{V.pid=1;entryView(D.entries[0])});
assert.doesNotMatch(await p.innerText('#ov'),/Move to|Move or copy/);
assert.match(await p.innerText('#ov'),/Copy to another khata/);
await p.click('[data-k=xkc]');await p.fill('#xkn','New');await p.click('[data-k=xkn]');await action.click();
assert.deepEqual(await p.evaluate(()=>calls.map(([path,b])=>[path,b.mode])),[['/entry/khata','copy']]);
await reset();await p.evaluate(()=>{calls=[];K.dp()});await action.click();await cancel.click();
assert.deepEqual(await p.evaluate(()=>calls),[]);
await reset();await init();
await p.evaluate(()=>{
 V.sh={t:'account'};sheet(hd('Delete account')+'<input id="dpw" value="fixture">');
 K.delacc(document.createElement('button'));
});
await action.click();await cancel.click();
assert.deepEqual(await p.evaluate(()=>calls),[]);
await reset();await init();
await p.evaluate(()=>{
 const e=LG().rows[0];e.cat='Transfer';e.expense=null;
 D.ledger.accts=[{id:2,kind:'b',name:'Bank',ob:0}];
 D.ledger.rows.push({...e,id:2,dir:'i',acc:2});
 olderTransfer(e);
});
await p.click('#pairChoiceToggle');await p.keyboard.press('End');await p.keyboard.press('Enter');
assert.equal(await p.inputValue('#pairChoice'),'2');
await reset();await p.evaluate(()=>{
 const [out,income]=D.ledger.rows;
 out.transfer_id=income.transfer_id='linked';lSheet('o',out);
});
await open();assert.match(await p.innerText('#reviewBody'),/Cash[\s\S]*Bank/);
await action.click();await cancel.click();assert.deepEqual(await p.evaluate(()=>calls),[]);
await reset();await p.evaluate(()=>K.expFilter());
await p.click('#expTypeToggle');await p.keyboard.press('End');await p.keyboard.press('Enter');
assert.equal(await p.inputValue('#expType'),'o');
await reset();await p.evaluate(()=>copyField('Copy setup key','synthetic'));
assert.equal(await p.inputValue('.cfc input'),'synthetic');await p.keyboard.press('Escape');
await p.goto('http://localhost/admin.html');
await p.evaluate(()=>{
 K=(Date.now()+100000)+'.fixture';window.requests=[];call=async body=>{requests.push(body);return {}};
 H.ux({dataset:{ph:'9000000000'}});
});
await p.fill('dialog input:first-child','9000000000');
const submit=p.locator('dialog footer button:last-child');
await submit.click();await p.fill('dialog input:last-child','DELETE');
assert.equal(await submit.innerText(),'Delete');
await submit.click();await wait();await submit.click();await wait();
assert.deepEqual(await p.evaluate(()=>requests),[]);
await submit.click();
assert.deepEqual(await p.evaluate(()=>requests),[{act:'deluser',phone:'9000000000',entries:1}]);
}
assert.deepEqual(errors,[]);console.log(prefix,'passed')
}finally{await b.close()}})()
