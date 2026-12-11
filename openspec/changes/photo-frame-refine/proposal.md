## Why

The number strip (`photo-number-strip`, PWA v74) tells reprints of one artwork apart, but on the reprint test
23% errors remained, and with exact card corners (the ceiling) — 16%. The detector finds Hough lines on a 512 px copy of the photo,
so frame corners are off by ~1% of the card width on average (median of the farthest corner: 1.28% on synthetic data),
while fractions of a percent matter for the narrow number strip. The owner on 2026-12-08: the next step is to refine the card frame before matching the strip.

## What Changes

- **Refining the frame by edges** (`refineEdges` in `web/detect.js`). Each found frame (and the fallbacks) is refined
  on the full-resolution photo: 40 points along each side (excluding rounded corners), at each a color profile
  along the normal within ±2.5% of the card width, the edge being the maximum difference fitted with a parabola; a line
  is fitted through the points with outlier rejection, and the corners are the line intersections. A second pass is within ±1.2%.
  A side without a confident edge stays as it was; if a corner moves more than 3% of the width, the frame does not change.
- Works for all cards, not only reprints: both the artwork hash and the color descriptor get more accurate.
- **Benchmark:** a "corners" column — the median frame error (the farthest corner from the exact one, % of the card width).
- Service worker — cache `v75`. Indexes, IndexedDB, the protocol and the spreadsheet do not change.

## Non-goals

- Changing the number strip and its index: a search over shifts with an exact frame was checked on validation — narrowing and dropping
  the scale do not help. The remaining reprint errors are the limit of the strip itself (48×8 from small catalog images).
- Paid APIs, neural networks, GPUs, npm dependencies.

## Impact

- Code: `web/detect.js`, `web/sw.js`, `tools/recog_bench.py`, `tools/test_detect.py`.
- Test (`tools/recog_bench/frame-v1.json` vs `v74.json`, currently in production): reprint top-1 77 → 83% (ceiling 84%),
  synthetic 93.6 → 94.6%, corner error 1.28 → 0.15%, real photos 8/10 unchanged, 60 → 64 ms per card (Node).
