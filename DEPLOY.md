# Bright Khata release and recovery checklist

This is a manual runbook. A passing check does not grant permission to merge,
deploy, change production settings or run migrations.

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
