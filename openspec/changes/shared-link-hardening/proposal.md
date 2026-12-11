# Proposal

## Why

Every view of a public `/shared` link reads the owner's Google Sheet without a cache and without a rate limit.
The Sheets API quota is shared per project (300 reads per minute): one script or a viral link would exhaust it for everyone,
and the queue in the owner's DO slows down their sync. Trade requests are protected only by a limit of 20 per hour per link.
We are not enabling Workers Paid (owner's decision 2026-12-10), so repeat views must be served from a cache.

## What Changes

- A snapshot of the selection in the owner's DO SQLite for 5 minutes: repeat views and trade requests do not read Sheets.
  A sync with card edits, revoking the link and disconnecting reset the snapshot.
- An edge view cache (data center Cache API, 60 s), including 404s — against code enumeration.
- Per-IP rate limiting (Workers Rate Limiting, free): 60 views and 5 trade requests per minute.
- Cloudflare Turnstile on trade requests through Drive links; it turns on when the owner sets `TURNSTILE_SECRET`
  and `TURNSTILE_SITE_KEY`. Until then the check is off and behavior is the same. The public `/api/config` returns the site key.
- Revoking a link and disconnecting Drive delete the short code routes `share-routes/<code>` from R2.
- Short code routes move to the private bucket `pokedex-private` (binding `ROUTES`): the image bucket will become
  public (the image domain, the next PR). Old routes are moved on read and by the hourly Cron.
- Short links are already the default for Drive; long `d/<account>/<id>` links still open (we don't break issued links).

## Capabilities

### Modified Capabilities

- `collection-sharing` — caching and protection of public links, Turnstile for trade requests.

## Impact

`worker/index.js`, `worker/google-collection.js`, `wrangler.jsonc` (`ratelimits`, the `ROUTES` bucket, cron), `web/shared.js`, `web/trade.js`,
new `web/turnstile.js`, `web/i18n.js`, `web/sw.js` (v77, `/api/` bypasses the shell cache). Tests `tools/test_drive_oauth.py`,
`tools/test_trade_requests.py`.

## Compatibility

The protocol and responses are the same; the old page shows the new `captcha` error code as a generic error. Apps Script links
(`s/…`, owner only) do not change. IndexedDB and the spreadsheet do not change.
