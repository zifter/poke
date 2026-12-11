## 1. Bucket and worker

- [x] 1.1 R2 bucket `pokedex-photos`, PHOTOS and SYNC_URL bindings in `wrangler.jsonc`
- [x] 1.2 `POST /api/photo`: token check via `status`, size and type limits, keys `photos/<date>/<id>.jpg|json`
- [x] 1.3 Worker test on stubs (`tools/test_training.py`)

## 2. App

- [x] 2.1 `web/training.js`: card and booster labels, sending once when online
- [x] 2.2 The photo is kept in memory until confirmation or "Hide"; sending after "Add checked" and the booster's "Add"
- [x] 2.3 The setting in "Settings", photo texts on the capture screen (ru/en)
- [x] 2.4 `tools/pull_photos.py` — download the set to a Mac

## 3. Release and verification

- [x] 3.1 `make test`, PWA release
- [ ] 3.2 A real photo from a phone got into the bucket with labels
