// Offline, deterministic fallback compiler. No network, deployment or database access.
// Keep a stand-alone Worker from the reviewed revision, never the pre-guard .83 Worker.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export const revision='81e1758576515de7e079d5427f4d51d6c4e93ecb';
const digest='5595749ebd5e10cf625a978944007e89870d08bb982ac90c37ee36eb1e0baf39';

// Both scheduled and HTTP paths use this gate. Never run a migration, backfill,
// schema downgrade or destructive legacy initialization during a rollback.
const gate=`let ready=0,LVOK=false;
const init=async q=>{
 if(ready)return;
 const required={
  table:'users sess parties entries lentries laccts ledgers receipts khbin ledger_changes opening_dates upi_hidden edit_actor edit_log pending_keys ledger_rollup chg',
  index:'ledger_seek edit_owner',
  trigger:'lv_len_i lv_len_u lv_len_d lv_lac_i lv_lac_u lv_lac_d lv_led_i lv_led_u lv_led_d lv_acc_dflt lv_len_pend lv_expense dx_ei dx_eu dx_ed dx_cuts_i dx_cuts_u dx_cuts_d dx_cutx_i dx_cutx_u dx_cutx_d dx_parties_d changes_INSERT changes_UPDATE changes_DELETE capture_lentries capture_entries clean_owner clean_open clean_pending roll_ins roll_del roll_sub roll_add roll_clean'
 };
 const [flags,objects]=await q.batch([
  q.prepare("SELECT k,v FROM meta WHERE k IN ('mig','controls1','pending1','roll1','pages1','delta1')"),
  q.prepare("SELECT type,name FROM sqlite_master WHERE type IN ('table','index','trigger')"),
  q.prepare("SELECT uid,acc,amt,dir,eid,pend,own,transfer_id,expense FROM lentries LIMIT 0"),
  q.prepare("SELECT uid,acc,size,n,i,o,tags,income,spent,last FROM ledger_rollup LIMIT 0")
 ]);
 const flagsByName=new Map(flags.results.map(x=>[x.k,x.v]));
 const names=new Set(objects.results.map(x=>x.type+':'+x.name));
 if(flagsByName.get('mig')!=='31'||
    ['controls1','pending1','roll1','pages1','delta1'].some(k=>flagsByName.get(k)!=='1')||
    Object.entries(required).some(([type,list])=>list.split(' ').some(key=>!names.has(type+':'+key))))
  throw Error('Recovery halted: incompatible or incomplete schema 31');
 LVOK=DOK=true;
 ready=1;
};
`;

export function fallback(source){
 // Exact copy-only Worker at 29670d2309dec4350283caeb8db1e748031b27d4.
 const copyOnly='37fc2e0caa00bf5e79e60fa2ed3e8e06c6d23b6725a026b9c305385c36f26026';
 const master='e6573f42bd4df82aa9743466189b53b4b0a92e6ac9ee2ae2e7d31570c679060a';
 const hash=createHash('sha256').update(source).digest('hex');
 if(![digest,copyOnly,master].includes(hash))
  throw Error('Expected a pinned copy-only worker.js or the exact worker.js from '+revision);
 const first=source.indexOf('let ready=0,LVOK=false;');
 const last=source.indexOf('const admSign=',first);
 if(first<0||last<=first)throw Error('Initialization boundaries missing');
 return source.slice(0,first)+(hash===master?gate.replace("table:'users","table:'deletion_actor deletion_intent deletion_log users").replace("trigger:'lv_len","trigger:'audit_removed_entries audit_removed_lentries detach_master cancel_master audit_classification lv_len"):gate)+source.slice(last);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const source=readFileSync(process.argv[2]||new URL('../worker.js',import.meta.url),'utf8');
 process.stdout.write(fallback(source));
}
