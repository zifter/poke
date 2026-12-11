## 1. Code

- [x] 1.1 The `poke.zifter.dev` route in `wrangler.jsonc`, `GOOGLE_REDIRECT_URIS`
- [x] 1.2 `SITE_URL` for "Share" links, previews and `canonical`; `og.jpg`
- [x] 1.3 Tests: sign-in on a third address, link domain

## 2. Owner and release

- [ ] 2.1 Google Cloud Console → OAuth client → Authorized redirect URIs: `https://poke.zifter.dev/api/drive/callback`;
      Authorized JavaScript origins: `https://poke.zifter.dev`; OAuth consent screen → Authorized domains: `zifter.dev` (already there, verify)
- [ ] 2.2 Deploy (`make pwa`): Cloudflare creates the DNS record and the `poke.zifter.dev` certificate
- [ ] 2.3 Check: `curl -sI https://poke.zifter.dev/` 200, Google sign-in on both addresses, an old `/shared` link opens
- [ ] 2.4 Turnstile (if enabled): add `poke.zifter.dev` to the widget domains
