## 1. Sending the snapshot

- [x] 1.1 Worker: `PUT /api/catalog` and `/api/price-ranks` — token, type, length, SHA-256, stream to R2; source in `/api/health`
- [x] 1.2 Cron — fallback only (snapshot older than 3 h)
- [x] 1.3 Apps Script: `pushCatalog` (the same JSON as `doGet`), the trigger installs itself from `tick`
- [x] 1.4 Tests: `tools/test_mirror.py`, `tools/test_catalog_push.py`

## 2. Release (after merge, at the owner's call)

- [ ] 2.1 `wrangler secret put CATALOG_PUSH_TOKEN`, `make pwa` (Worker first)
- [ ] 2.2 `make push`; Script Properties `CATALOG_PUSH_URL=https://poke.zifter.dev`, `CATALOG_PUSH_TOKEN`
- [ ] 2.3 An hour later: `/api/health` → `catalogSource: "push"`; Cron CPU in Workers analytics below 1 ms
