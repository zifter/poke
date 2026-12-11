# Proposal

## Why

The `/img/` mirror pulled from the source any URL matching the catalog pattern. The pattern allows infinitely
many keys, and the scrydex source answers a nonexistent card with a placeholder image that has its own MD5 for each
size; only the `small` placeholder was filtered out. `/img/` had no rate limit of its own. As a result the R2 bucket and Worker
invocations could be spent without bound (security review 2026-12-11, high finding).

## What Changes

- Catalog image index `catalog/image-keys.json`: URL stems (without scheme, size and extension). Apps Script sends it
  together with the catalog (`PUT /api/image-keys`, the same token), or the hourly Cron pulls it (`?imageKeys=1`).
- The mirror pulls only a card image from the index (any size) and the logo/symbol of a set that has cards in the
  index. While there is no index, the old pattern applies.
- scrydex placeholders are filtered for all sizes (small, medium, large, logo). Only `image/png`,
  `image/jpeg`, `image/webp` are accepted; a stored object with another type is served with the type from its extension.
- A source refusal (no image, placeholder) is remembered for an hour in the data center Cache API; a 404 outside the index is cached by the browser for an hour.
- `/img/` rate limit: binding `IMG_LIMIT`, 120 requests per minute per IPv4 or IPv6 /64 network; beyond that — 429.
- Cron makes a one-time pass over `images.scrydex.com/` in the bucket and deletes objects with the placeholder ETag (MD5).

## Non-goals

- The WAF rule and the shared Worker limiter are a separate change (`rate-limit-hardening`).
- The R2 image domain (`img.poke.zifter.dev`) does not invoke the Worker and does not change here.

## Capabilities

### Modified Capabilities

- `card-images` — the mirror pulls only catalog images.

## Impact

`worker/index.js`, `src/Code.js` (`publicImageKeys_`, `doGet ?imageKeys=1`, a third snapshot in `pushCatalog`),
`wrangler.jsonc` (`IMG_LIMIT`), `tools/test_mirror.py`, `tools/test_catalog_push.py`.

## Compatibility

IndexedDB, the sync protocol and sheets do not change. The PWA does not change: on a mirror 404 or 429 the service worker, as
before, goes to the source. An old Apps Script without `?imageKeys=1` answers with its own JSON — Cron discards it, and the mirror
works with the old pattern. Deploy order: Worker, then `make push` + `make deploy` of Apps Script (or the other way round —
a PUT to an unknown path is simply not stored).
