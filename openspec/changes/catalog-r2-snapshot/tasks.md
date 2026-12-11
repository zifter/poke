## 1. Catalog snapshot

- [x] 1.1 `refreshCatalog` on Cron, response check without parsing JSON (10 ms CPU)
- [x] 1.2 `serveCatalog`: Cache API → R2 → Apps Script, saving the first response, ETag and 304
- [x] 1.3 `tools/test_mirror.py`: R2 bypassing Apps Script, a bad response does not overwrite, Cron, 304
- [ ] 1.4 Deploy (once the owner approves): `make pwa`, check `curl -I /api/catalog` → `x-catalog: r2` after the first request
