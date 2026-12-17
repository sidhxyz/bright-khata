# Bright Khata

A shared khata and private ledger. This branch is a review candidate. The Worker, HTML, service workers and security headers belong to the same release.

## Review changes

* The server commits a save receipt with the record. The browser reuses the receipt for a retry of the same details on the same device. Only confirmed transactions enter the balance. A matching khata amount, date and direction prompts for confirmation, including when the other person recorded it first.
* Moving an entry to another party waits for any required approval. The old amount counts once until the move succeeds. The personal ledger records move with it. Ledger entries already linked to a khata cannot be copied to it again.
* New transfers use paired identifiers. A confirmed removal deletes both halves together. Older transfers marked Transfer stay protected until independently reconciled. Historical duplicates are never merged automatically.
* Use the sync status to refresh. Verify a previously unconfirmed payment online before entering different details. Browser storage, the mobile number, request type and full submitted details determine which pending receipt is reused. Clearing browser storage, changing devices or changing the request can break that association.
* Statement preparation respects date, due, search and direction filters. Review the file before sharing. Filtered totals cover matching confirmed entries only. Cash and bank totals exclude card and loan rows and amounts awaiting account assignment.
* New registrations require an administrator to verify the mobile and Google address. Push notifications show generic text. Keep the device locked because signed-in sessions keep a local cache.
* The 15-day khata bin records shared entries, linked ledger rows removed by the operation, and sharing exceptions together. Older bin records can restore only the information originally stored. The bin does not cover every deletion or replace a database backup.

## Test without real accounts

Use Node.js 24 from the repository root.

```sh
node tests/audit.mjs
node tools/release.mjs --check
```

Tests use an in-memory SQLite database and simulated browser and PDF interfaces. They never contact the app, a real bank or Cloudflare. Run staging checks in [DEPLOY.md](DEPLOY.md) before release.
