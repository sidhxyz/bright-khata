# Phase 1 release notes

Review the Worker first and the 1.1.1.84 client separately. Neither review authorizes production changes.

## Storage and compatibility

D1 stays at schema 31. No backfill. New Khata archives use JSON v3 with a nullable expense field for each owner-scoped row. Entries-only arrays and v2 remain readable. Older readers must refuse v3. Missing historical labels stay null. Restore receipts and transactional batches remain in force.

The new client uses /entry/copy, /entry/move and /ledger/revise. Do not enable it before checking the new Worker. A protected edit compares the ledger version from sheet open inside SQL. This conservatively rejects unrelated concurrent ledger changes too. Source copy uses an owner-specific copy:<Ledger ID> receipt. A new, independent transaction has its own ID. Deleting a shared entry never frees a receipt. Do not synthesize source IDs for old copies.

A pending move keeps the existing delete consent flow. Its destination party ID is private in move:<entry ID> in meta. A keep or cancellation discards the intent. Only final agreement or a valid direct move can replace the source in one batch. The original owner’s linked Ledger row stays in place. Independently edited counterparty records retain their existing ownership rules. Check pending moves before administrative purges or rollback.

Legacy clients retain reads, account-bound Khata creates and snapshot-checked classified edits. Unscoped /entry submissions are rejected before replay because the old move handler would otherwise continue to deletion. Intentional party copies use /entry/party-copy with the visible source and a stable request ID. Missing revisions on plain and paired edits return 409. A server cannot reconstruct historical intent for a move already started by another version. Never resolve those records automatically.

## Recovery and rollback

Before any future authorized rollout, verify an isolated restore and recovery point. Keep the forward-compatible Worker running if the client is rolled back. Use the prior matching HTML, headers and shell assets. Restrict legacy write traffic during rollback. For a server incident, roll forward or use a compatibility build retaining the v3 reader and writer, reserved receipts and move handling. Never revert directly to the old Worker with unresolved moves. It could treat approval as ordinary deletion. Freeze affected writes first. Never roll the database back automatically.

diagnostics/financial-phase1.sql contains one read-only aggregate statement. Use only on an approved isolated snapshot. Similar repeated rows can be valid. The diagnostic cannot prove past intent, detect overwritten edits, identify every cross-party duplicate or recover absent labels. Verify archived ownership and authenticated source evidence, both parties’ statements and approval history before proposing any targeted correction. Published reports with bad signs or dates need recomputation only. No historical changes are part of these PRs.

## Verification

Run node tests/recovery.mjs and node tests/financial-phase1.mjs with Node 24. Run tests/accounts.cjs with the local Playwright configuration after the frontend update. Test two fresh sessions, a cached old session and independent account ownership before approving a release. Live D1, remote WebSocket delivery and issuer credit treatment remain unverified.
