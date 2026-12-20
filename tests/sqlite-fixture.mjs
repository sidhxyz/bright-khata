// Node 24. Synthetic in-memory SQLite only. No external calls.
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const db=new DatabaseSync(':memory:');
function prepare(sql){
 const bind=(...args)=>{
  const run=()=>{
   const values=[],query=sql.replace(/\?(\d+)/g,(_,i)=>{values.push(args[i-1]);return '?'});
   const stmt=db.prepare(query),params=values.length?values:args;
   if(stmt.columns().length)return {results:stmt.all(...params)};
   return {meta:stmt.run(...params),results:[]};
  };
  return {run,all:run,first:()=>run().results[0]};
 };
 return {...bind(),bind};
}
const env={ADMIN_KEY:'fixture-only',DB:{prepare,batch(statements){
 db.exec('BEGIN');
 try{const result=statements.map(s=>s.run());db.exec('COMMIT');return result}
 catch(e){db.exec('ROLLBACK');throw e}
}},HUB:{idFromName:String,get:()=>({fetch:async()=>{}})}};
const src=read('worker.js').replace(/^import .*cloudflare:workers.*$/m,'const waitUntil=()=>{};');
const worker=(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'))).default;
const post=async(path,body,ok=true)=>{
 const response=await worker.fetch(new Request('https://fixture.invalid/'+path,{
  method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(body)
 }),env,{});
 const data=await response.json();
 assert.equal(response.ok,ok,path+' '+JSON.stringify(data));assert(response.status<500);
 return data;
};
export {db,prepare,env,worker,post,read};
