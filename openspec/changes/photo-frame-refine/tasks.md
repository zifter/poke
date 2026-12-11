## 1. Benchmark

- [x] 1.1 A "corners" column (frame error) in `tools/recog_bench.py`; summaries `v74.json`, `val-v74.json`

## 2. Frame refinement

- [x] 2.1 `refineEdges` in `web/detect.js`: normal profiles, parabola, a line with outlier rejection, two passes
- [x] 2.2 Wired into `detectCards` (main and fallback frames), option `refine: false`
- [x] 2.3 Tuning on validation: range, profile resolution, a fallback original frame (did not help — not enabled)
- [x] 2.4 Test `tools/test_detect.py`; final measurement on test (`frame-v1.json`)
- [x] 2.5 Service worker `v75`

## 3. Verification

- [x] 3.1 `make test`
- [ ] 3.2 Android: refinement time on a phone
- [ ] 3.3 Real photos of reprints (none in the training set yet)
