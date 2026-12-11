## 1. Benchmark

- [x] 1.1 The `reprint` type (reprints, high-resolution images), set v4; summaries `v73.json`, `val-v73.json`

## 2. Number strip

- [x] 2.1 `tools/build_strip.py`: strip code for cards with a similar artwork → `web/strip.json`; `make phash`
- [x] 2.2 `web/numstrip.js`: the same code in JS, alignment search, reordering a tie; `tools/test_numstrip.py`
- [x] 2.3 `web/phash.js`: loading `strip.json`, only cards of the same artwork (`catalogDistance` ≤ 40)
- [x] 2.4 Tuning the grid, area and margin on validation; final measurement on test (`number-v1.json`)
- [x] 2.5 Service worker `v74`

## 3. Verification

- [x] 3.1 `make test`
- [ ] 3.2 Real photos of reprints (none in the training set yet)
- [ ] 3.3 Android: strip matching time on a tie
