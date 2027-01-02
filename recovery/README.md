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

## Phase 4B audit compatibility

The compiler also accepts the exact audit-hardened source. Its generated LF output
must hash to `bd5787131e98dec4b6968f483e4c47e81f2e6762f541d64627aae023a5eca41a`
(SHA-256). The prior copy-only source at de00a7464db4bfb70cb0c39ec58e8b79e9edc541
produces `3a4ab8d069672b595812f94da43ccda97bcd24fd7fac53aaa8947c1396b870d3`.
The earlier checksum above applies only to 81e1758. Older handlers can expose
legacy audit details again. Require owner approval, a verified independent backup,
the matching code and digest, and a synthetic recovery pass before a release or
rollback. Keep schema 31, bindings, keys, receipts and pending journals intact.

## Incident response

1. Record UTC interval, version, action type and aggregate symptoms in restricted
   incident notes. Never copy raw requests, tokens, contacts or financial details.
   Preserve evidence and notify the owner. Verify the report independently.
2. For suspicious sign-ins, verify ownership through an independent channel and
   authorize targeted session revocation. For unexpected admin activity, suspend
   privileged changes, review recovery and export activity, and coordinate access
   containment with the owner. The shared admin role cannot identify a person.
3. For Worker failures, check errors, CPU, duration and Cron Events against the
   release timeline. Check D1 reads, writes and storage before retries. Defer
   nonessential jobs with approval if capacity is constrained.
4. For a balance discrepancy, stop affected retries, preserve encrypted queues and
   reconcile receipts, paired transfers and balances before resuming. Never replay
   unknown outcomes blindly. Test recovery offline. Obtain separate approval for
   any deployment, database recovery or credential change. Verify reconciliation
   and document decisions, impact and follow-up before closure.

Critical logging waits for one insert attempt. An audit failure cannot prove that
an action failed. Warnings are limited per isolate and unavailable historically
when Workers Logs is off. Use aggregate metrics first. Before enabling any telemetry
review URL/query metadata, access, sampling and plan limits. Avoid tracing by default.

Retention proposal only — measure actual daily event volume and storage first.
Target 30 days for security events with a 5 MiB planning budget and 80% review
threshold. Escalate capacity conflicts and preserve incident holds. Current
probabilistic maintenance gives no minimum retention. No new purge is authorized.
