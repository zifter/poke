## 1. Worker

- [x] 1.1 `worker/labels.js`: owner access (session + `LABELS_OWNERS`, `LABELS_TOKEN`), metadata stripping, photos, previews, labels with If-Match, history, queue list
- [x] 1.2 `signedInAccount` in `worker/google-auth.js`; the route in `worker/index.js`; the `LABELS` binding in `wrangler.jsonc`

## 2. Studio

- [x] 2.1 `web/studio.html`, `studio.js`, `studio.css`, `studio-i18n.js` (en, ru); `/studio*` noindex in `web/_headers`
- [x] 2.2 Upload, queue filters, pre-labeling with `recog.js`, review (frames, crop, top 5, classes, flags, search, drawing), keyboard, versions

## 3. Tools

- [x] 3.1 `tools/labels.py push | pull | list`, hand `labels.json` / `binders.json` import
- [x] 3.2 `tools/recog_bench.py --source studio | <folder>`, per-class table
- [x] 3.3 `tools/serve_studio_test.py`, `tools/test_labels.py`

## 4. Release (owner)

- [ ] 4.1 `wrangler r2 bucket create poke-labels`; secrets `LABELS_OWNERS`, `LABELS_TOKEN`
- [ ] 4.2 `make pwa`; `tools/labels.py push ~/poke-bench/owner-binders/2026-12-12`
