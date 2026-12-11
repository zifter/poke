## Why

On a binder page the detector completes missing 3×3 grid cells from the lines of neighboring cards. If a pocket is empty,
the completed cell still gets a similar catalog card (distance 58–76 with a display threshold of 100), and the phone
shows it as found. The page benchmark (PR #6, main/v75, binder synthetic set, 25 pages, 203 cards): 21 false positives,
19 of them empty pockets; precision of what is shown 85.9%, pages without errors 24%. On 2026-12-08 the owner approved
a separate fix.

## What Changes

- **Empty pocket** (`dropEmptyPockets` in `web/detect.js`). For each detector frame a texture is computed — the mean
  brightness difference between neighboring points of a 32×45 grid inside the frame (without the border) on the full-resolution photo. The reference is the median
  texture of frames found by edges on the same page (at least three needed), so lighting, blur and the size
  of cards in the photo do not matter. A completed cell with texture below 0.5 of the median, or an edge-found one below 0.25,
  is considered an empty pocket and does not get into the detector result: it is neither matched nor shown.
- Single photos (fewer than three edge-found frames) do not change. The option `detectCards(img, { pockets: false })` disables filtering.
- Service worker — cache `v76`. Indexes, IndexedDB, the protocol and the spreadsheet do not change.

## Non-goals

- Other false positives on a page (a second frame on the same card): 2 on test, a separate task.
- Detector misses (91% found): a separate task.
- Paid APIs, neural networks, GPUs, npm dependencies.

## Impact

- Code: `web/detect.js`, `web/sw.js`, `tools/test_detect.py`.
- Tuning on validation (25 pages): empty pocket texture 0.01–0.37 of the median, completed real cards ≥ 0.78,
  edge-found cards ≥ 0.41; false positives 16 → 2, found and correct unchanged.
- Test (`tools/recog_bench/pocket-v1.json` vs `v75.json`, currently in production): binder — false positives 21 → 2
  (empty pockets 19 → 0), precision of what is shown 86.0 → 94.7%, pages without errors 24 → 48%, found 91.1% and correct 87.2%
  unchanged, 296 → 269 ms per page (Node). All synthetic data (top-1 94.6%), reprint (83%) and real photos (8/10) unchanged.
