# Proposal

## Why

Security review of 2026-12-11 (both reports, medium): the Apps Script web app answers anonymously, and heavy calls ran
without a secret: `?catalog=1` (builds the whole catalog), `readShare` (reads the whole `Cards` sheet) and `submitTrade`
on old links bypassed the Worker, so they had neither Turnstile nor a per-IP limit. `/api/photo` parsed the body and asked
Apps Script about every unknown token. Strings of the legacy token sync were written to the sheet as is, so a value
starting with `=` became a formula (Codex, medium).

## What Changes

- The Worker-Apps Script secret is the existing `CATALOG_PUSH_TOKEN` (Script Property = Worker secret). Apps Script accepts
  `readShare`, `submitTrade` and the new `catalogSnapshot` only with it (field `key` in the POST body, compared by SHA-256).
  With the secret set, GET `?catalog=1`, `?priceRanks=1`, `?imageKeys=1` are refused. Without the secret nothing changes.
- The Worker fetches snapshots with POST `catalogSnapshot` and the secret; an older Apps Script (before the update) is
  served by the fallback GET.
- Old links (`#s.<code>`, `#s/<deployment>/<id>`) are read through the Worker: `GET /api/shared/legacy/<id>`
  (`SHARED_LIMIT`, 60 s edge cache); a trade request is `POST /api/shared/legacy/<id>/trade` with Turnstile and
  `TRADE_LIMIT`. The links keep opening.
- `/api/photo`: the token moves to `Authorization: Bearer`; `Content-Length` (<= 8.3 MB), token format, `PHOTO_LIMIT`
  (30 per minute per IP) and the token itself are checked before the body is parsed. A bad token is remembered for
  10 minutes; with the Worker secret `SYNC_TOKEN_SHA256` the token is checked without Apps Script.
- `doPost` with a `null` or array body gets a short refusal instead of an exception.
- Legacy sync: strings in `Cards`, `Wishlist`, `Binders`, `Incoming` are written as literals (an apostrophe before
  `= + - @`, as for trade requests); numbers, dates and flags as before.

## Non-goals

- Turning off the legacy token sync or the old links.
- Rotating `SYNC_TOKEN`.

## Capabilities

### Modified Capabilities

- `trade-wishlist`: trades on old links go through the Worker.
- `photo-scan`: order of checks in `/api/photo`.

## Impact

`src/Code.js`, `worker/index.js`, `web/shared.js`, `web/training.js`, `web/sw.js` (v101), `wrangler.jsonc`
(`PHOTO_LIMIT`), tests.

## Compatibility

IndexedDB and the sync protocol do not change. Sheets: same columns; new values starting with `=…` are stored as text
(the sheet returns them without the apostrophe). The PWA updates itself (network-first shell, SW v101). Deploy order:
`make pwa` (Worker + PWA), then `make push` + `make deploy` (Apps Script). Until Apps Script is updated the Worker reads
old links and snapshots the old way. An installed PWA of the previous version sends photos without the header until it
reloads and gets 401 (the upload is voluntary and never retried).
