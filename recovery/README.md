# Schema 31 financial fallback

The pre-guard Worker is unsafe even if it can read schema 31. Its account deletion path can erase an opening and reassign a bank transaction to Cash. Do not use that version as a writable fallback.

This recovery target preserves the guarded request handlers, scheduled handler and Hub from commit `81e1758576515de7e079d5427f4d51d6c4e93ecb`. The offline compiler checks the exact SHA-256 of that source and replaces only database initialization with a read-only compatibility check. It does not import a future Worker at runtime. No configuration, credentials or customer data are embedded.

Run locally with Node 24 from this checkout

```sh
node tests/schema31-fallback.mjs
node recovery/schema31.mjs > /tmp/bright-khata-schema31.mjs
sha256sum /tmp/bright-khata-schema31.mjs
```

Expected output checksum is `9829ecd830bc6b1ea356341b95d9b408b6747c2c11b4fa98bec130c9308a8394` with LF line endings. Keep the verified output independent of later code changes. If the local source has advanced, supply the pinned revision's worker.js as the first argument. A hash mismatch must stop the build.

The primary must have completed schema 31 controls, paging, rollups, pending keys and change tracking. Missing markers, missing required objects or a newer version stop initialization. This is a code fallback for a compatible database. It cannot correct damaged historical data, replace a backup or cure a defect shared by both versions. Revalidate on a new schema or changed bindings. Do not undo migrations or automatically restore data. The regular Worker entry point and hosting configuration remain unchanged.

The test uses in-memory SQLite. It checks legacy and paged reads, guarded deletes, request replay and state before, during and after fallback. Hosted D1 semantics, deployment switching and recovery point availability require separate verification.
