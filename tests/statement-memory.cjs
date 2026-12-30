// Use only the existing, locally supplied pinned jsPDF file. No CDN requests.
const assert=require('node:assert/strict'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:360,height:800}});
  await p.route('**/*',r=>r.request().url()==='http://localhost/index.html'?r.fulfill({path:'index.html'}):r.abort());
  await p.goto('http://localhost/index.html');
  if(await p.isVisible('#in'))await p.click('#in');
  assert.ok(await p.evaluate(()=>{
   const doc={internal:{pages:[null,['x']]},getNumberOfPages:()=>1,output:()=>new ArrayBuffer(10)};
   const spool=statementSpool(doc,1200);spool.seal();
   try{spool.finish()}catch(e){return e.message.includes('structure')}
   return false;
  }));
  if(!process.env.JSPDF_FILE)return console.log('Invalid structure rejected. Real PDF comparison needs JSPDF_FILE.');
  await p.addScriptTag({path:process.env.JSPDF_FILE});
  const pairs=await p.evaluate(async()=>{
   A={name:'Owner',phone:'9000000000',token:'isolated'};
   D={ledger:{set:1,open:0,accts:[{id:1,kind:'b',name:'Bank',ob:60000}],rows:Array.from({length:2300},(_,i)=>({
    id:i+1,d:i%3?'2024-03-01':'2024-02-29',acc:1,note:i%117?'Tést '+i:'चाय ₹ '+i,amt:i+1,dir:i%2?'i':'o'
   }))}};
   V.tab='l';V.f={k:'all'};V.lq='';
   const stream=statementSpool,out=[];
   for(const type of ['all','o']){
    V.lt=type;
    for(const use of [false,true]){
     statementSpool=use?stream:(doc=>stream(doc,0));
     const {blob}=await mkLPdf();
     const bytes=new Uint8Array(await blob.arrayBuffer());
     const binary=Array.from(bytes,x=>String.fromCharCode(x)).join('').replace(/\/CreationDate \([^)]*\)/g,'').replace(/\/ID \[[^\]]*\]/g,'');
     out.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(binary)))));
    }
   }
   return out;
  });
  assert.deepEqual(pairs[0],pairs[1]);assert.deepEqual(pairs[2],pairs[3]);assert.notDeepEqual(pairs[0],pairs[2]);
  console.log('Full and filtered PDF bytes agree after volatile metadata, including Hindi images');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
