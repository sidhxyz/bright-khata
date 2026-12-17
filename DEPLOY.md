# Bright Khata release review

This change set does not deploy itself. Do not use the live database for staging. Keep the current release, its configuration, and a tested database recovery point available.

## 1. Protect the existing data

1. Record the active frontend build, Worker version, D1 database binding and migration marker. This release targets the version 28 schema. Test older or partially migrated databases separately. A missing required table or field must be investigated before rollout.
2. Confirm the D1 recovery window. Take a fresh export into restricted storage and verify a restore into a separate non-production database. Keep financial data, passwords, authenticator material and exports out of Git. Use only synthetic test accounts in ordinary development.
3. Before and after staging, compare entry counts, amounts and signs by party, account and date. Include pending items, balances, linked entry IDs, access cuts, sharing exceptions and the bin. Inspect old duplicate candidates manually. Never deduplicate on identical amounts alone.
4. On first request, the Worker checks the migration marker. The 28 upgrade adds receipts, enrollments, pending_moves, write_guard, lentries.xfer and an index. It checks required columns, increments sync versions and marks schema 29. Existing financial rows are not backfilled. Startup on an empty database also creates core tables. Use a staging plan capable of the initial query count. The Worker cannot recreate missing historical data.

## 2. Isolate staging

* Copy wrangler.toml into a private staging configuration. Change the Worker name and D1 database name and ID. Bind separate Durable Objects. Do not deploy a test using the production identifiers from this repository. Use separate origins and an authorized Google test client. Set both frontend API addresses, content policies and the origin in tools/release.mjs to match staging.
* Configure ADMIN_KEY, ADMIN_TOTP, TFA_KEY, VAPID_PUBLIC, VAPID_PRIVATE and VAPID_SUBJECT in the secret store. Retain the existing encryption key for existing authenticator records. Confirm the administrator has enrolled their authenticator before switching over. Missing admin second factor configuration disables admin access. New authenticator setup requires the encryption key. Existing legacy secrets are sealed on successful Google sign-in when a key is available.
* Set ALLOWED_ORIGINS and ADMIN_ORIGINS to the correct exact origins. Include the admin site in both lists. Protect admin access with an independent access policy and rate limits. Use a host that applies _headers at the intended routes. Verify response headers on the actual host.
* Google verifies the Google account. Mobile ownership is checked manually in this release. Independently call the registered number, confirm the intended Google address and check earlier records for a recycled number. If ownership of older records is uncertain, stop and resolve it privately. In Admin → Users choose Approve verified mobile. The approval is bound to the number and email, expires in 30 minutes and is consumed during registration. For recovery verify identity before approving a replacement Gmail. Do not give an authenticator or admin key to a customer.

## 3. Validate

* Run node tests/audit.mjs and node tools/release.mjs --check with Node 24. Regenerate headers after any inline script change using node tools/release.mjs. The Python compatibility launcher delegates to Node.
* Exercise real sign-in, expiry, account switching and sign-out in two staging browsers. Verify the previous account, live updates, private previews and notifications are inaccessible after switching users.
* Simulate timeout after commit, retry across reload, two intentional identical payments, simultaneous entries by both parties, and a move accepted or declined. Verify both sides and personal ledgers. Test a linked transfer and a protected legacy transfer. Check that hidden history does not affect the sender's requested payment.
* Test a multi-account ledger, an overdue entry, a partially paid card bill and an upcoming due day. Verify scheduled events and push retries on actual staging devices. Review Worker errors and delivery logs. The scheduler processes bounded groups. Measure capacity at expected load.
* Check real PDF generation and sharing on Android and iOS, including due-only, search, money-in and money-out views. Review files before sharing. Verify cache isolation and app updates after reopening.
* Test archive failure, restore conflicts and quota failures. A blocked restore must leave the backup intact. An older snapshot cannot supply missing linked ledger data. Reconcile it separately.

## 4. Release only with approval

The read-only CI job creates a versioned static package. It never pushes a commit or deploys a Worker. A manual build can use node tools/release.mjs --stage with a numeric GITHUB_RUN_ID. Publish only the static package, never the full repository. Update the Worker and frontend as a coordinated release. Old clients must reload before new saves because they lack receipts. Do not enable writes until both versions pass a test with approved test accounts.

If checks fail, pause writes and reconcile new activity before any rollback. An old Worker can run older migrations, miss pending moves and bypass paired transfers. Do not automatically downgrade or restore over the live database. Test recovery in isolation and obtain explicit approval first.
