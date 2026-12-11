## Why

Before opening the repository, an audit (2026-12-10) found places that are easier to abuse once the code is open.
The addresses and protocol are visible in the site's JS already, so it is better to close them before the announcement. On 2026-12-10 the owner approved
fixes C1–C5. Security headers (C5) are already done in `launch-observability` (PR #15), so they are not here. The Cloudflare plan stays free. Caching and read limits for shared links (C2), the per-IP limit and
Turnstile for trade requests in the Worker are done by the separate change `shared-link-hardening` (PR #10), so they are not here.

## What Changes

- **C1. Image mirror** (`worker/index.js`). Pulling from the source and writing to R2 — only for catalog-shaped URLs:
  `images.pokemontcg.io/<set>/<number>[_hires].png`, `images.scrydex.com/pokemon/<set>-<number>/<size>`,
  `assets.tcgdex.net/en/…/(low|high|logo|symbol).<ext>`. For `tcgplayer-cdn.tcgplayer.com` there is no pulling: only
  what is already in the bucket is served (35 unnumbered energies uploaded by `make images`). Other URLs — 404 without a request to
  the source. The patterns were checked against all 42k catalog image URLs, including large ones.
- **C3. Trade requests** (`src/Code.js`, `worker/google-collection.js`). Limits count only unprocessed
  requests (`new`): the whole inbox — 1000, one link — at most 50, plus the existing 20 per hour per link. Processed and
  deleted requests do not fill the inbox, and one link does not take the whole inbox. In Apps Script the write happens under the document
  lock (`LockService.getDocumentLock`, not the ScriptLock of background jobs); a busy lock is an `unavailable` error.
- **C4. Shared links only to our backend** (`web/shared.js`). A `#s/<deployment>/<id>` link with a foreign Apps Script
  no longer requests it and shows "link not found". Drive links and short links do not change.
- Service worker — cache `v84`. IndexedDB, the push/pull protocol and sheets do not change.

## Non-goals

- Caching and limits for `/shared`, Turnstile, moving short link routes — `shared-link-hardening`.
- The image domain and the Referer check on `/img/` — `image-cdn-domain`.
- WAF rules and paid Cloudflare features.

## Impact

- Code: `worker/index.js`, `worker/google-collection.js`, `src/Code.js`, `web/shared.js`, `web/sw.js`.
- Users of their own Apps Script backend (an API URL setting) can no longer share `#s/…` links through
  `cards.zifter.dev` (owner's decision).
- Tests: `tools/test_mirror.py`, `tools/test_trade_requests.py`, `tools/test_drive_oauth.py`.
- Deploy: the Apps Script backend (`make deploy`), then Worker + PWA (`make pwa`).
