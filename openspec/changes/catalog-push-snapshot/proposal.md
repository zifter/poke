# Proposal

## Why

The load check (PUBLIC_LAUNCH_PLAN.md, section 1.6) showed: the hourly Cron Worker that pulls the catalog snapshot
from Apps Script spends 8.8–15.5 ms of CPU against the free tier limit of 10 ms. The Worker buffers 6 MB
of response in memory because Apps Script answers without `Content-Length`, so streaming into R2 is impossible. A request without gzip
did not help (#21, reverted in #25). CPU grows with the catalog. The owner approved before stage 2: the snapshot is sent by
Apps Script, not pulled by the Cron Worker.

## What Changes

- Apps Script hourly (trigger `pushCatalog`) builds the same JSON that `doGet?catalog=1` and `?priceRanks=1` return
  and sends it with `PUT /api/catalog` and `PUT /api/price-ranks` with `Authorization: Bearer <CATALOG_PUSH_TOKEN>`,
  `Content-Length` and `X-Content-SHA256`.
- The Worker checks the token (constant-time comparison), type, length (at least a minimum, at most 64 MB) and hash format,
  and streams the body into R2 with SHA-256 verified on the R2 side. The body is neither buffered in the Worker nor parsed.
- Cron stays as a fallback: it pulls the snapshot itself only if the snapshot is older than 3 h (Apps Script not configured or did not send).
- `/api/health` shows the snapshot source (`catalogSource`: `push` or `pull`).
- Setup: Worker secret `CATALOG_PUSH_TOKEN`; Script Properties `CATALOG_PUSH_URL` and `CATALOG_PUSH_TOKEN`.
  The `pushCatalog` trigger installs itself from the hourly `tick` once the settings are set.

## Capabilities

### Modified Capabilities

- `guest-catalog` — source of the public catalog snapshot.

## Impact

`worker/index.js`, `src/Code.js`, `wrangler.jsonc` (comment), `.dev.vars.example`, `AGENTS.md`;
tests `tools/test_mirror.py`, `tools/test_catalog_push.py`. The PWA, IndexedDB, sync protocol and sheets do not change.
Free tier: +48 Worker invocations per day (two PUTs per hour), CPU per invocation — header checks and token SHA-256;
in normal mode Cron only does two R2 `head` calls. Apps Script UrlFetchApp quota: +48 per day out of 20,000.

## Compatibility

The `/api/catalog` and `/api/price-ranks` responses do not change; installed PWAs notice nothing. Order: Worker with
the secret, then Apps Script (`make push`) and Script Properties. Until Apps Script sends, Cron pulls the snapshot
as before. Rollback: remove `CATALOG_PUSH_TOKEN` from Script Properties (or the previous Worker — PUT returns 405,
and the previous Cron keeps pulling by itself).
