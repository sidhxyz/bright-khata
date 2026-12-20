# Party read history rollout

This feature requires a separate, approved D1 change. The Worker does not run
the migration. The Worker checks for the table on read acknowledgements
and read-aware sync requests until it finds it. A restart is unnecessary. Without the
table, existing sync clients remain supported but cross-device reads are
unavailable. Do not release the updated client first.

1. Confirm the target D1 binding, backup, Time Travel recovery point and an
   isolated restore drill. Save the existing Worker, site and security headers.
2. Use synthetic accounts in staging. Apply party-reads.sql before starting the
   candidate Worker. Verify the table, unique user/entry constraint, sync index
   and account removal trigger. The script creates only new objects.
3. Check that two sessions agree after opening a party, signing out, signing
   back in and reconnecting after a failed request. Test incoming vs outgoing
   entries, filtered views, old clients and archive restoration. Check record
   counts, IDs, transaction amounts and balances against the baseline.
4. Only after explicit production approval, repeat the verified migration,
   publish the Worker and check that an authenticated test sync using
   trackReads returns owner, readIds and readSeq. Then publish the matching
   client, service worker assets and generated headers together.
5. To roll back, restore the prior client and Worker as a pair. Leave the new
   table, index and account deletion trigger intact. The old code ignores the
   table. Preserve the receipts for a later retry. Never roll back financial
   data to reverse a UI update.

## Behaviour and privacy

Opening a party acknowledges incoming transactions in the rendered list,
including rows below the fold. Filters exclude hidden transactions. While
the party is open, the same rule applies to new arrivals in the foreground.
The entry-level New label is retained during the initial visit. The homepage
badge clears after returning. Bell notifications remain independent.

Only the receiving account can create its own receipts. Entry IDs survive
archival. Restoring an identical entry ID retains its receipt. No historical
financial values change. Account deletion removes its server receipts.
The first upgrade can import IDs covered by the old local marker in a
matching signed-in cache. The old marker was approximate. Missing history
cannot be reconstructed, so older items may appear new once.

Offline batches store numeric entry IDs under an opaque account-specific
key, without names, phones, amounts, session tokens or notes. Only unsent or
unconfirmed batches survive ordinary logout, so the same account can retry.
Anyone with access to the browser storage can still see these pending IDs.
Clearing browser storage before delivery loses unconfirmed acknowledgements.
Old clients cannot send read receipts. The server accepts up to 500 IDs per
request. Retain the existing logout cleanup of bk_seen and bk_d.
