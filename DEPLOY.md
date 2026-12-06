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
2. Upload index.html, admin.html and _headers to your front-end host.
3. Bump the cache version in your sw.js so phones fetch the new index.html.

Apps opened before step 2 lose the live (websocket) connection until reloaded; everything else keeps working.

## 3. After EVERY edit of the script inside index.html or admin.html

    python3 make_csp.py

then upload the new _headers. Skipping this makes the browser block the edited script (blank app).
If anything looks broken, rename `Content-Security-Policy` to `Content-Security-Policy-Report-Only` in _headers to debug.
`_headers` works on Cloudflare Pages and Netlify. GitHub Pages ignores it.

## 4. Do in the Cloudflare dashboard (no code)
- Zero Trust > Access: put the admin page behind an Access policy (your email + MFA).
- Security > WAF > Rate limiting: add a rule for /google and /admin on the Worker.
- D1 > your database > Time Travel: confirm it is on and try one restore.
