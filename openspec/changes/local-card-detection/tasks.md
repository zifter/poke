## 1. Detector

- [x] 1.1 `web/detect.js`: color edges, Hough along the gradient direction, segment support, 63:88 quadrilaterals
- [x] 1.2 Selection: blocks by corner cells, card halves, polarity penalty, orientation agreement, grid completion, reading order
- [x] 1.3 Quick Node checks on drawn pages (`python3 tools/test_detect.py`)

## 2. Local matching

- [x] 2.1 `web/phash.js`: window hash through a homography and a pyramid (`artHashQuad`, `hashesForQuad`, `photoSource`)
- [x] 2.2 Frame choice by the catalog, aspect-ratio variants, adjusting uncertain ones, conflict resolution (`matchDetections`)
- [x] 2.3 `localItem`: confident — checked; no margin — candidates; reprints — check the set
- [x] 2.4 Synthetic benchmark `tools/test_detect.py --bench N` and comparison with the previous path

## 3. Screen and Gemini

- [x] 3.1 `rPhoto`: local result right away, Gemini in parallel; offline/no key — local only
- [x] 3.2 `mergeReview`/`keepEdits`: pairs by IoU, edits are kept, Gemini-only cards are appended, a late answer is discarded
- [x] 3.3 Chrome: the "Photo" screen without a key and with a fake Gemini (edits made before the answer are kept)
- [x] 3.4 Service worker `v26`: `detect.js` and `phash.json` in the offline shell

## 4. Requirements and verification

- [x] 4.1 AGENTS.md, README.md and `openspec/config.yaml`: new wording of the photo rule
- [x] 4.2 Upgrade from the previous version: IndexedDB does not change (`tools/test_upgrade.py`), the `UI.review` format is the same
- [ ] 4.3 The owner's real photos (3×3 page, single card, sleeves): share found and top1, tune thresholds
- [ ] 4.4 Time on a phone (Android Pixel 7 / iPhone): from the shot to the review screen under ~1 s
- [ ] 4.5 Deploy: PWA only (`make pwa`), the backend does not change; after deploy check photos in airplane mode
