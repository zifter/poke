## 1. Server

- [x] 1.1 Selection snapshot in the DO SQLite (5 min), reset on card edits, revoking and disconnecting
- [x] 1.2 Edge view cache (60 s, 200 and 404), per-IP rate limiting
- [x] 1.3 Turnstile for trade requests (off without a secret), `/api/config`
- [x] 1.4 Deleting `share-routes/<code>` on revoke and disconnect
- [x] 1.5 Routes in the private `ROUTES` bucket, moving old ones on read and by Cron

## 2. Client

- [x] 2.1 Turnstile widget in the trade request dialog, the token in the `x-turnstile` header, error text
- [x] 2.2 SW v77: `/api/` bypasses the shell cache

## 3. Owner and release

- [ ] 3.1 Owner: a Turnstile widget in the Cloudflare dashboard, `TURNSTILE_SITE_KEY` in `wrangler.jsonc`, the secret via `wrangler secret put TURNSTILE_SECRET`
- [ ] 3.2 Owner: a WAF Rate limiting rule for `/api/` (free tier — 1 rule) so that a flood does not spend Worker requests
- [ ] 3.3 Before deploy: `npx wrangler@4 r2 bucket create pokedex-private`
- [ ] 3.4 Deploy once the owner approves (`make pwa`), check `/shared` in production
