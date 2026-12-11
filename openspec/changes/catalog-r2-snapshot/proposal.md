# Proposal

## Why

Right now the public catalog (`/api/catalog`, `/api/price-ranks`) calls the owner's Apps Script on every data center cache miss
(8.4 s, regular account quotas). At public launch that is hundreds of calls per hour and a risk of timeouts; if
Apps Script is down, new users get no catalog. We are not enabling Workers Paid (owner's decision
2026-12-10), so the catalog must be served cheaply: from R2 and the Cache API.

## What Changes

- An hourly Worker Cron Trigger pulls the catalog and price ranks from Apps Script and stores a snapshot in R2
  (`catalog/catalog.json`, `catalog/price-ranks.json`).
- A visitor request: data center Cache API → R2 snapshot → Apps Script (only while there is no snapshot; the response is saved to R2 right away).
- A bad source response (error, not JSON, truncated JSON, `ok:false`) does not overwrite the previous snapshot.
- Snapshot ETag and a 304 response to a repeat request.

## Capabilities

### Modified Capabilities

- `guest-catalog` — source of the public catalog.

## Impact

`worker/index.js`, `wrangler.jsonc` (`triggers.crons`), test `tools/test_mirror.py`. Apps Script, the protocol, IndexedDB and
the PWA do not change. Free tier: 1 cron out of 5, ~720 R2 class A operations per month, class B operations only on a Cache API miss.

## Compatibility

The response is the same JSON as from Apps Script; installed PWAs notice nothing. Rollback — the previous Worker (the R2 snapshot is simply not read).
