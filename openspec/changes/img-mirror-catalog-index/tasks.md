## 1. Code

- [x] 1.1 `src/Code.js`: `publicImageKeys_`, `?imageKeys=1`, a third snapshot in `pushCatalog`
- [x] 1.2 `worker/index.js`: index, `inCatalog`, placeholders of all sizes, types, negative cache, `IMG_LIMIT`, Cron cleanup
- [x] 1.3 `tools/test_mirror.py`, `tools/test_catalog_push.py`; check on the real catalog — all catalog images, `_hires`/`large` and `set-art.js` logos pass

## 2. After merge (owner)

- [ ] 2.1 `make pwa` (Worker), then `make push` and `make deploy` (Apps Script); after the next `pushCatalog`, `catalog/image-keys.json` appears in R2
- [ ] 2.2 Check: `/img/images.scrydex.com/pokemon/zzzq-1/large` → 404 without `x-mirror: filled`
