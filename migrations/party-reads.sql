-- Apply separately after backup and staging validation. No changes to financial tables.
CREATE TABLE IF NOT EXISTS party_reads (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  uid INTEGER NOT NULL,
  eid INTEGER NOT NULL,
  UNIQUE(uid,eid)
);
CREATE INDEX IF NOT EXISTS party_reads_sync ON party_reads(uid,seq);
-- Entry receipts survive archive and restoration with the same entry id.
CREATE TRIGGER IF NOT EXISTS party_reads_cleanup AFTER DELETE ON users
BEGIN
  DELETE FROM party_reads WHERE uid=OLD.id;
END;
