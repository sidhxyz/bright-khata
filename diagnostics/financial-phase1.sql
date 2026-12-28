-- Aggregate triage only. Use on an authorized, isolated snapshot.
-- Possible matches require review. No customer identifiers or categories returned.
WITH archives AS (
 SELECT id, CASE WHEN json_valid(ent) THEN ent ELSE 'null' END doc FROM khbin
), repeated AS (
 SELECT count(*) n FROM entries WHERE st='a'
 GROUP BY a,b,dir,amt,d,coalesce(kh,''),coalesce(note,'') HAVING count(*)>1
), pairs AS (
 SELECT uid,transfer_id FROM lentries WHERE transfer_id IS NOT NULL
 GROUP BY uid,transfer_id HAVING count(*)<>2 OR count(DISTINCT dir)<>2
 OR min(amt)<>max(amt) OR min(d)<>max(d) OR min(acc)=max(acc)
 OR count(expense)>1
), cards AS (
 SELECT a.uid,a.id FROM laccts a LEFT JOIN lentries l
 ON a.id=l.acc AND a.uid=l.uid AND l.pend=0 WHERE a.kind='c'
 GROUP BY a.uid,a.id,a.ob HAVING min(a.ob,0)+coalesce(sum(
 CASE WHEN l.dir='i' THEN l.amt ELSE -l.amt END),0)>0
)
SELECT 'legacy or unreadable archive payloads' signal,count(*) n FROM archives
 WHERE json_type(doc) IN ('array','null')
UNION ALL SELECT 'archive rows missing category field',count(*)
 FROM archives a,json_each(a.doc,'$.lentries') j WHERE json_type(j.value,'$.expense') IS NULL
UNION ALL SELECT 'similar accepted entry groups',count(*) FROM repeated
UNION ALL SELECT 'transfer groups to reconcile',count(*) FROM pairs
UNION ALL SELECT 'unresolved move requests',count(*) FROM meta WHERE k GLOB 'move:*'
UNION ALL SELECT 'cash entries before opening date',count(*) FROM lentries l JOIN ledgers g
 ON l.uid=g.uid WHERE l.acc=0 AND l.pend=0 AND l.d<g.od
UNION ALL SELECT 'possible positive card positions',count(*) FROM cards;
