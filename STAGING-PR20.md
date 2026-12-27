# PR 20 · One-button staging check

This test uses a dedicated, empty Cloudflare account. It does not need Codex credentials, a frontend, Google sign-in, Pages, production exports, or pre-created databases.

## Set up once

1. **Cloudflare** — In a separate account with no production access or other workloads, enable Workers and choose a workers.dev subdomain like `bk20-stage-pine42`. The suffix after `bk20-stage-` must be 4–24 lowercase letters or digits. Leave Workers and D1 empty. The plan must support D1 and SQLite Durable Objects.
2. **Token** — My Profile → API Tokens → Create Token → Custom. Grant only **Account / Workers Scripts / Edit** and **Account / D1 / Edit**. Include only that staging account. Set a short expiry. Never use a Global API Key or give the token production access.
3. **GitHub** — Repository Settings → Environments → New environment → `staging`. Enable Required reviewers and select a trusted reviewer. Under Deployment branches and tags choose Selected branches and tags. Add only the branch `feature/personal-expenses`, with no tags or wildcards. Disable admin bypass where available. Save the rules. If required reviewers are unavailable, stop and use a plan or repository that supports protected environments.
4. **Inside that environment** add one environment secret and two environment variables. Do not use repository-wide secrets or paste tokens in chat.
   - Secret `PR20_STAGE_TOKEN` = the short-lived staging token.
   - Variable `STAGE_ACCOUNT` = staging Cloudflare account ID.
   - Variable `PRODUCTION_ACCOUNT` = actual production account ID, used only to reject a match. Both IDs are 32 lowercase hex characters from the respective dashboard overviews. Neither is a D1 UUID.
5. **Enable dispatch** — GitHub only lists manual workflows present on the default branch. Have a maintainer register **only** `.github/workflows/pr20-staging.yml` at the same path through a separate reviewed change. Do not merge PR 20 for this. First ensure default-branch pushes cannot trigger any production release, including automatic Pages builds. If that cannot be guaranteed, defer registration. The runner script stays on the feature branch. Enable Actions and permit the pinned GitHub checkout and setup-node actions.

## Run from a phone

1. In a mobile browser open the repository → Actions → **PR 20 isolated staging**. Use desktop site mode if the controls are hidden.
2. Tap **Run workflow**, select **feature/personal-expenses**, then tap **Run workflow**. A run on another branch is skipped and does not count.
3. The reviewer checks the exact commit, especially the workflow and runner, before choosing **Review deployments → staging → Approve and deploy**. This approves only the disposable staging job. Never approve untrusted branch changes. Keep debug logging off.
4. Open the run. Require a green **Migrate disposable D1 and check live ledger sessions** step. A skipped, cancelled, or failed run is not verification.

## What runs

The job reads the protected environment rules, checks the account IDs, staging subdomain and empty Workers/D1 inventories, then creates a random disposable D1 and two sequential Workers with their own Hub bindings. It uses a pinned schema 30 Worker from the PR base and the reviewed schema 31 Worker from the selected commit. Worker hashes must be re-reviewed if either changes. No Wrangler defaults, production config, cron, client, or external package installation is used.

The first Worker initializes D1 and is removed before migration. Only synthetic users, opening balances, a historical transaction and two random session hashes are inserted. The test compares records across migration, checks the version and trigger, and opens two real WebSockets through the normal one-use ticket endpoint. Each successful write must notify both sessions before sync. It checks concurrent ₹5 submissions, the ₹7.50 edit, removal, copy, duplicate rejection, deletion and retry after deletion. Financial assertions use integer paise from synchronized rows. This is a backend test, not a physical device, Google login or production backup test.

## Failure and recovery

No API response bodies or credentials are logged. The job reports the phase and disposable prefix. It attempts cleanup on success or failure. Forced cancellation, a lost API response, or revoked permission can leave resources. In that staging account only, inspect the printed prefix, remove its Workers first and its disposable D1 last. Never delete unrelated resources to satisfy the empty-account guard. Revoke the token when finished.

The disposable test is not a production rollback. Once schema 31 exists, retain a tested schema 31-compatible Worker. Version 30 rejects schema 31. For a UI rollback reissue the previous client with a higher BUILD and matching regenerated headers. Never lower the database marker or drop the expense column. Before any separately approved production release confirm Time Travel coverage and a recovery point, rehearse an isolated restore, and reconcile intervening writes. See DEPLOY.md.
