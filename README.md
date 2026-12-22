# Bright Khata

Bright Khata includes a shared Khatabook, a personal ledger and account reports.
The browser app uses a Cloudflare Worker with D1 and a Durable Object for live updates.

## Project map

| File | Responsibility |
| --- | --- |
| index.html | Main UI, local session, ledger calculations and PDF statements |
| admin.html | Admin panel |
| worker.js | API, database migrations, reminders and live updates |
| wrangler.toml | Cloudflare resource bindings and scheduled events |
| sw.js, push-sw.js, admin-sw.js | Offline shell, notifications and network-only admin navigation |
| make_csp.py | Generates the host security headers from the HTML scripts |

## Local verification

Use Node 24 and Python 3 from the repository root. The SQLite tests use disposable
records, simulate a migration failure and compare a restored backup with the original.

```sh
node tests/phase-one.mjs
node tests/recovery.mjs
node tests/repair.mjs
node tests/integrity.mjs
node tests/background.mjs
node tests/bell-push.mjs
python3 make_csp.py --check
```

For browser checks, install Playwright and its Chromium browser in a development checkout.

```sh
npm install --no-save --package-lock=false playwright@1.56.1
npx playwright install chromium
node tests/shell.cjs
node tests/party-reads.mjs
node tests/popup-scroll.cjs
node tests/bell-browser.cjs
node tests/bell-offline.cjs
node tests/accounts.cjs
node tests/large.cjs
node tests/accessibility.cjs
node tests/privacy.cjs
node tests/performance.cjs
```

Set `CHROMIUM` to use a system executable. Set `JSPDF_FILE` to a local copy of
the pinned jsPDF 2.5.1 UMD file to include PDF download tests. The browser fixtures
intercept requests. Opening the HTML directly uses the configured Worker URL.

## Performance comparisons

Save the baseline HTML outside the checkout, then compare both versions in the same browser.

```sh
git show 4579c95:index.html > /tmp/bright-khata-before.html
BASELINE=/tmp/bright-khata-before.html node tests/performance.cjs
```

The benchmark uses 100 parties, 5,000 shared entries and 1,000 personal ledger rows.
It checks the rendered markup for sorting, filters, search, row changes and summaries.
Reported medians measure repeat rendering and layout after warmup. They exclude
network latency, initial loading and paint. Run comparisons away from a date change
because fixtures use the current day.

The homepage rebuilds its party summaries each render. The list renderer expects one
root element per row and reuses unchanged leading and trailing rows. When changing
list markup, test both empty and populated states and compare with a full render.

## Release

After HTML or version changes, run `python3 make_csp.py` and commit the generated
`_headers` with the HTML. See [deployment and staging checks](DEPLOY.md).
The checks workflow has read-only repository access and does not deploy the app.

### Release checks and compatibility paths

Run `node tests/shell.cjs` with Node 24 for synthetic lookup failures,
network diagnostics, update prompts and offline shell checks. For each
client release, increment `BUILD` manually and regenerate `_headers` together.
The repository-root `bump-version.yml` is an inactive example. It never
commits changes. Follow the [release and recovery checklist](DEPLOY.md).

The current sign-in flow uses Google. Legacy password sign-up, sign-in,
SMS password reset and ordinary password-change endpoints are retired.
Their older forms and handlers are retained for compatibility review.
A second-factor recovery request is separate from SMS password reset.
Do not use the legacy paths as evidence of active recovery support.

In `index.html`, the historical `filterSheet` and `loSheet` helpers and
the hidden `#upd` banner are not the current action targets. The ledger
filter opens `lfSheet`, Cash opens `accSheet(0)` and application updates
use the `#fup` dialog. Preserve old handlers until compatibility with
cached clients and active menu paths has been reviewed.

### Background alerts

See [Bell and device push rollout](DEPLOY.md#bell-and-device-push-rollout)
for the automatic D1 trigger migration, staging checks and rollback.

Use the existing Worker note helper for new Bell types. Each insert queues
one job per registered device. The existing revision ping wakes dispatch.
A new kind with plain text in the name field works automatically. Put any
custom wording in the shared bellContent function in index.html and run
python3 make_csp.py to regenerate worker.js and _headers. Avoid a second
push call for a Bell event. A new independently computed request source
requires a recipient rule, trigger, target resolver and click test.

The existing notes and pending requests remain authoritative. Profile → Notifications controls push on this device. Active sessions show
notification details automatically. Names and amounts can appear on the lock screen. Reopen existing installations after the
upgrade to refresh their service worker and authenticated binding.
