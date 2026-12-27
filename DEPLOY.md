# Bright Khata release and recovery checklist

This is a manual runbook. A passing check does not grant permission to merge,
deploy, change production settings or run migrations.

## Personal Expenses rollout (build 1.1.1.76)

1. Follow the backup and staging checks below. Deploy the Worker first. Its normal
   initialization advances D1 to version 31, adding nullable lentries.expense
   and a ledger version trigger. Existing rows remain unclassified.
2. Verify the schema marker and trigger on staging. On two sessions for the
   same owner, classify and remove a withdrawal. Confirm the second session
   refreshes without a balance change and a different owner cannot see the row.
3. Publish index.html with the matching _headers. Run node tests/phase-one.mjs
   (includes tests/expenses.mjs) and node tests/accounts.cjs before release.
4. For client rollback retain a schema-compatible Worker. Version 30 rejects a
   newer migration marker. Never lower the marker or drop expense data to roll back.

## Prepare the release

- Confirm the intended commit, branch and linked Cloudflare and GitHub Pages
  projects. Check automatic branch builds, preview URLs, production bindings
  and scheduled triggers before publishing any branch. Keep previews isolated
  from real users, production D1, live sign-in and notification delivery.
- For a client release, increment the last numeric component of the single
  `const BUILD` in `index.html`. Use a number higher than every published
  build. Check for a competing release before merging. The repository-root
  `bump-version.yml` is an inactive manual check. No automatic bump or push
  runs from that file.
- After any inline script or version change, run `python3 make_csp.py`, inspect
  the diff and include the matching `_headers` with the HTML. Run
  `python3 make_csp.py --check`, `node tests/shell.cjs` and the full checks in
  README.md. Use Node 24. Save the prior Worker version, client package,
  headers, manifests, service workers and icons together for rollback.
- Confirm any changed display calculations and obtain owner approval before
  releasing them. Record remaining test gaps with the release decision.

## Configuration checklist

Review the intended environment in the provider dashboard. Verify secret
names and availability without printing credentials. Never paste secrets
into the repository, browser assets, test fixtures or logs. For new staging
installations only, provision separate secrets through the platform's secret
manager. Preserve existing production keys, sessions and recovery information.

| Setting | Required check |
| --- | --- |
| `ADMIN_KEY` and `ADMIN_TOTP` | A strong independent key and enrolled second factor. Verify administrator access and recovery in staging. |
| `TFA_KEY` | Preserve the original encryption key for existing two-factor secrets. A replacement can prevent recovery. |
| `VAPID_PUBLIC` and `VAPID_PRIVATE` | Use the matching Web Push P-256 pair in the format expected by the Worker. Public is the base64url uncompressed point, private is the base64url private scalar. Keep the private key server-side. Preserve existing subscription keys. |
| `VAPID_SUBJECT` | Use a valid operator contact URI, such as `mailto:ops@example.org`. Confirm push enrollment and delivery with an isolated test service and simulated recipients. |
| Google client ID | Confirm the client ID matches the Worker's expected audience and the exact authorized origins in the identity provider. Use a separate staging client for tests. |

The global Worker response policy applies to preflight requests, including
admin calls. Configure exact origins without URL paths or trailing slashes.
For separate frontend and admin origins, put **both** in `ALLOWED_ORIGINS`
and only the admin origin in `ADMIN_ORIGINS`.

```toml
[vars]
ALLOWED_ORIGINS = "https://app.example.org,https://admin.example.org"
ADMIN_ORIGINS = "https://admin.example.org"
```

For a shared origin use that one value in both settings. Confirm preflight
and JSON requests from the intended origins and verify that unrelated origins
are rejected in staging. Do not rely on CORS for account authorization. Verify
admin access controls, MFA, WAF rate limits for Google and admin endpoints,
and dedicated D1 and Durable Object bindings for each environment.

## Data protection before any production change

1. Identify the exact database and Worker release. Inspect startup schema
   and maintenance code. Treat any schema or historical record change as a
   separate approval requiring a reversible plan and a tested recovery path.
2. Have the authorized operator confirm D1 Time Travel coverage, record a
   recovery point and verify the protected backup inventory. Keep backup
   material outside the repository. Never use customer data as test fixtures.
3. Require a documented successful isolated restore drill before release.
   Compare integrity checks, user and party counts, account owners and
   opening balances, transaction IDs, dates, amounts, timestamps, transfer
   pairs, receipts, ledger links, consent, recovery and recycle bin records.
   Use synthetic data for application regression tests. A passing SQLite
   fixture alone cannot establish production recoverability.
4. If verification fails, stop the release. Preserve both current and recovery
   copies. Do not overwrite production with a test or historical snapshot.

## Staging verification and approved release order

- Use synthetic accounts and disposable staging storage. Replace all live
  endpoints with staging equivalents in the isolated test environment.
  Check sign-in, account recovery, shared entries, retries, PDF statements,
  offline launch, session expiry and simulated push. Confirm a forced update
  waits for the target build to be available. Test the previous and new
  client against the candidate Worker before releasing either.
- Verify actual response headers on the home, admin and speed routes, including
  extensionless and alternate paths used by the host. Confirm CSP, frame
  protection, HSTS, the admin `no-store` policy and service worker cache
  revalidation. Cloudflare Pages and Netlify support `_headers`. GitHub Pages
  ignores it. Use a host or gateway that enforces the intended headers.
  Keep route prefixes aligned with the deployed paths and disable inline
  script transformations.
- The app keeps a local session and a financial snapshot for offline use.
  Verify their cleanup on logout and expiration. Custom account labels remain
  scoped by phone on that device. Do not share browser profiles.
- After explicit release approval, the operator publishes the approved,
  backward-compatible Worker first, then the matched client package. Check
  availability of the new BUILD and all assets before issuing update notices.
  Monitor authorization errors, failed saves, scheduler health and unexpected
  balance differences. Halt the rollout if any safety check fails.

## Rollback and recovery

Stop further releases and review pending update notices. Use the saved
matched client package. For an installed PWA, reissue the prior client with a
newer BUILD and regenerated headers so the update check can recognize it.
Verify old and new clients remain compatible before restoring a prior Worker
version. Preserve database contents, account IDs, encryption keys and push
registrations. Do not purge browser data. If any record discrepancy appears,
isolate the affected operations, retain evidence and have the authorized
operator compare recovery copies separately. Reconcile writes made since the
recovery point before considering any database restoration. Require separate
approval for recovery actions affecting customer data.

## Financial and notification release 1.1.1.70

Release the Worker, application and admin client together in a coordinated
window. The backend requires the original form fields for editing, operation
IDs for copies and announcements, and explicit note IDs for read receipts.
Older clients may receive a refresh-required response. Reopen the installed
app online and refresh the admin page. Check the build before retrying.
During rollback, coordinate both clients and Worker to preserve these guards.

The existing receipts table uses the reserved uid 0 for admin notice retries.
Legacy pending decisions use the existing accepted and rejected states and
do not create retrospective ledger entries. Check representative legacy rows
in staging. No historical corrections are run. Reconcile any existing duplicate
copies or misassigned cash entries manually with the account owner before
considering a separate correction.

Run the complete README test list. In staging also exercise concurrent edits,
account removal while saving, pair cleanup rollback and due reminders with
different cut boundaries. Verify D1 batch behavior, capacity and latency.

## Bell and device push rollout

### Before release

1. Follow the release checklist above, record a D1 Time Travel bookmark and
   rehearse on an isolated staging Worker, D1, Hub and HTTPS app origin with
   synthetic users. The checked-in wrangler.toml and index.html point at
   production. For staging use a separate Wrangler config with staging
   bindings, change the staging client API and CSP origins, regenerate
   headers, and verify the network targets before sign-in. Never bind a
   preview to production data or send a broadcast in production for QA.
2. In Workers & Pages → the target Worker → Settings → Variables and Secrets,
   verify VAPID_PUBLIC (base64url uncompressed 65-byte P-256 public point),
   VAPID_PRIVATE (matching base64url 32-byte private scalar) and VAPID_SUBJECT
   (valid mailto contact). Reuse the deployed pair. Rotating requires
   resubscription. Only the public key may reach clients. Restrict
   ALLOWED_ORIGINS to the authorized client origins, including the admin
   origin where applicable. Keep existing authentication secrets unchanged.
3. Confirm DB is D1, HUB is the SQLite-backed Hub Durable Object with
   alarms, and cron is `*/15 3-15 * * *` UTC. Verify current plan limits for
   Worker requests, D1 reads/writes and Durable Object operations. Web Push
   needs no additional paid gateway or Firebase SDK.
4. Use Node 24, Python 3 and the project's Playwright Chromium setup. Run
   the regression workflow and these checks at the repository root.

```sh
python3 make_csp.py --check
node --input-type=module --check < worker.js
node --check push-sw.js
node tests/background.mjs
node tests/bell-push.mjs
node tests/bell-browser.cjs
node tests/bell-offline.cjs
```

### Release order and verification

1. After approval, coordinate automatic builds so the Worker runs first.
   Deploy the reviewed revision through the linked Cloudflare production
   build on main (`npx wrangler deploy` from repository root). If using a
   manual deployment, avoid a second automatic deployment. Verify a normal
   API request initializes the Worker. Initialization installs seven
   idempotent triggers in a single D1 batch. No manual ALTER, data import,
   new table, or historical notification backfill is required. Confirm the
   marker is 1 and all seven names appear before proceeding.

```sql
SELECT v FROM meta WHERE k='bellPush1';
SELECT name FROM sqlite_master WHERE type='trigger' AND name GLOB 'bk_push_*' ORDER BY name;
SELECT COUNT(*) AS pending FROM meta WHERE k GLOB 'pq:*';
```

   Expect bk_push_notes, bk_push_khren, bk_push_khdel, bk_push_oldreq,
   bk_push_entry_I, bk_push_entry_U and bk_push_entry_D. Stop rollout if
   any are missing or logs report "Bell delivery triggers unavailable".
   The trigger writes participate in the original D1 transaction. Check
   D1 write latency and quotas under a realistic staging broadcast load.
   External delivery uses background tasks. Monitor queue growth and errors
   without recording endpoints, session digests, keys or message text.
2. Publish matching static files via the existing GitHub Pages main build.
   Verify the new BUILD, matching inline CSP, manifest, icons, sw.js and
   push-sw.js at the app path over HTTPS. Confirm the app worker owns the
   app and the push worker owns only the __push/ subdirectory. Reopen old
   clients once online to refresh. Confirm the correct version in Profile.
3. In staging use two devices for one test account and another account as
   sender. Enable alerts explicitly under Profile → Notifications. Verify
   permission denial leaves Bell usable. Test one payment request, three
   reminders together, entry changes, pending requests and an admin notice.
   Compare each eligible device with Bell, including timestamps and taps.
   Test automatic details after reopening a previously masked installation. Check sign-out,
   revoked sessions, switching accounts, expired links and offline recovery.
   Repeat on Android Chrome and installed PWA, iOS 16.4+ Home Screen PWA,
   and supported desktop browsers, including active, minimized, closed-tab,
   locked and restarted states. Verify ordinary app updates and offline load.

### Delivery limits and recovery

- Existing ps: and px: metadata bind devices and consent. pd: records the session
  binding for detailed alerts, pe: timestamps current entry requests and pq: holds
  transient delivery references. At most five subscriptions per account.
  Sign-out revokes delivery. Deploy the Worker before enrolling devices.
  Existing limited grants retain their 60-day limit. Turning alerts off and
  back on with 1.1.1.73 or later grants ongoing delivery until revoked.
  Ongoing devices with a matching details grant may show names and amounts
  after session expiry. Limited grants remain masked after expiry. Opening
  protected content still requires an active session.
- Jobs can be reclaimed after two minutes. Temporary transport failures
  retry with exponential backoff from one minute up to two hours per interval.
  Offline TTL is capped at 24 hours from the event. Check both cron triggers.
  Recovery runs every five minutes all day. Reminder timing is unchanged. Old, deleted
  or unauthorized items can be skipped. Device replay suppression stores
  up to 1,024 IDs for 48 hours. Provider acceptance cannot guarantee
  display. The OS controls vibration, sound, grouping and truncation.
- On a client failure, restore the prior matched static package and retain
  the compatible Worker while investigating. For Worker rollback, pause
  writes during an approved maintenance window, record a fresh bookmark,
  drain or expire outstanding jobs and alarms, and coordinate reverting
  the Worker with disabling the seven listed triggers and removing only
  their bellPush1 marker under separate migration approval. Reconcile
  residual delivery metadata before re-enabling. Avoid overlapping legacy
  and new senders. Never restore the financial database to undo a push
  release.
