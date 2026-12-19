# Bright Khata security patch: deploy steps

## 1. Secrets (once)
Run each, paste the value when asked:

    npx wrangler secret put ADMIN_KEY        # 40+ random characters (replace the old one)
    npx wrangler secret put TFA_KEY          # any long random text. Set it ONCE and never change it.
    npx wrangler secret put VAPID_SUBJECT    # mailto:you@yourdomain.com

Admin authenticator (second factor for the admin panel):

    python3 -c "import base64,os;print(base64.b32encode(os.urandom(20)).decode())"
    npx wrangler secret put ADMIN_TOTP       # paste that text
    # Google Authenticator -> + -> Enter a setup key -> paste the same text

Origins (put in wrangler.toml under [vars], or as secrets):

    ALLOWED_ORIGINS = "https://YOUR-APP-DOMAIN"
    ADMIN_ORIGINS   = "https://YOUR-ADMIN-DOMAIN"   # can be the same domain

Not set = open like before (nothing breaks), but set them.

## 2. Deploy order
1. `npx wrangler deploy` (worker.js). Everyone stays signed in; tables are created automatically.
2. Run `python3 make_csp.py` after any HTML or version change, then `python3 make_csp.py --check` and `node tests/phase-one.mjs` (Node 24).
3. Publish the HTML, generated `_headers`, service workers, manifest and icons together. Disable host transformations of inline scripts. Cloudflare Pages and Netlify support this file. GitHub Pages ignores it.

## 3. Staging verification

Use a separate test account and a disposable database. Verify Google sign-in, statements, offline reopening, notification permissions and session expiry before release. Inspect the actual headers on the home, admin and speed pages. Confirm that the admin response uses `no-store`. Keep a matched copy of the prior HTML and headers for rollback.

The app retains the signed-in session and financial snapshot locally for offline reopening. Logout or an expired session clears the snapshot and read markers. Custom account labels remain scoped by phone on this device until account deletion or browser data removal. Do not share a browser profile when device-level privacy is required.

## 4. Do in the Cloudflare dashboard (no code)
- Zero Trust > Access: put the admin page behind an Access policy (your email + MFA).
- Security > WAF > Rate limiting: add a rule for /google and /admin on the Worker.
- D1 > your database > Time Travel: confirm it is on and try one restore.

## Local privacy regression checks

With Playwright installed, run `node tests/privacy.cjs`. Set `CHROMIUM` to a local executable if using system Chromium. To include a PDF download test, set `JSPDF_FILE` to a local copy of the pinned jsPDF 2.5.1 UMD build. Browser requests use fixtures and simulated response headers. Live identity services and delivery are outside these checks.
