## Why

On 2026-12-08 the owner asked to improve the card recognition model: first a benchmark with test data,
then training and measuring improvements on it. Local matching (`local-card-detection`) compares only the brightness dHash
of the artwork window. On the benchmark (`tools/recog_bench.py`) it fails in three cases:
- cards with a smooth image (energies, full art): the hash does not see colors, and glare and holo change its bits;
- the frame is confused with the edge of a sleeve, a toploader or half of the card;
- reprints with the same artwork: they cannot be told apart by image without the number.

## What Changes

- **Benchmark** `tools/recog_bench.py` (`make bench`): 10 real photos of the owner from the training set and
  1325 synthetic photos of the test split (14 distortion types). The catalog is split into groups of identical
  artwork: test 20%, val 10%, train 70%. Metrics: top-1/top-5, correct artwork, set and number,
  confident answers and their accuracy, time, a per-type breakdown, worst errors. The baseline is `baseline.json`.
- **Color descriptor of the card** (`web/embed.js`, index `web/embed.json`, ~1.1 MB). The top of the rectified card
  (name and artwork) → a 16×14 brightness grid and an 8×7 chroma grid → an LDA projection to 32 numbers. The projection is trained
  by `tools/train_embed.py` on 88k distorted copies of train-split cards: perspective, lighting, glare, reverse-holo
  foil, sleeve, blur, JPEG, an inaccurate frame. The final distance: 0.3·dHash + 0.7·descriptor
  on the dHash scale (0..256), so the `VIS` thresholds in `core.js` do not change.
- **A confident dHash is not overridden**: if the dHash margin is ≥ 12 with d ≤ 90, the answer stays as is.
- **An uncertain frame is chosen and adjusted by the final distance**, not only by dHash.
- `embed.json` is optional: if it is missing or its card list does not match `phash.json`, recognition
  works as before. `make phash` recomputes `embed.json` with the existing projection (`--reuse`).
- The service worker puts `embed.js` and `embed.json` into the offline shell (cache `v73`).

## Non-goals

- Neural networks, WebGL/WASM and npm dependencies: the PWA stays build-free.
- Telling reprints apart by number: Gemini does that when online.
- Changes to the frame detector (`detect.js`). Detector misses are the next step.

## Impact

- Code: `web/embed.js` (new), `web/phash.js`, `web/app.js`, `web/sw.js`, `tools/train_embed.py`,
  `tools/test_embed.py`, `tools/recog_bench.py`, `Makefile`.
- Data: `web/embed.json` — a new static file. IndexedDB, the protocol and the spreadsheet do not change.
- Result on the test split: synthetic top-1 91.8 → 94.1%, top-5 95.3 → 96.7%, correct artwork
  94.1 → 96.4%, accuracy of confident answers 99.7% (unchanged); real photos 7/10 → 8/10;
  local matching time 52 → 57 ms per card (Node, Apple M5 Max).
