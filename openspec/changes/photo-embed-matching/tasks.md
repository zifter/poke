## 1. Benchmark

- [x] 1.1 Synthetic generator (14 distortion types) and labeling of real photos (`tools/recog_bench/real.json`)
- [x] 1.2 Split by artwork groups: test / val / train
- [x] 1.3 Metrics, per-type breakdown, worst errors, `--save` / `--compare` / `--rescore`, `make bench`
- [x] 1.4 Baseline: `baseline.json`, `val-baseline.json`

## 2. Descriptor

- [x] 2.1 `tools/train_embed.py`: features, distorted copies of the train split, LDA, calibration, int8 index, `--reuse`
- [x] 2.2 `web/embed.js`: the same features in JS; parity check `tools/test_embed.py`
- [x] 2.3 `web/phash.js`: mixed distance, confident dHash protection, frame choice by the mixed distance
- [x] 2.4 Weight and variant tuning on validation, final measurement on test (`embed-v1.json`)
- [x] 2.5 Service worker `v73`: `embed.js`, `embed.json` in the shell; `make phash` recomputes `embed.json`

## 3. Verification

- [x] 3.1 `make test`
- [ ] 3.2 Android: photo parsing time and memory on a real phone (single card and a 3×3 page)
- [ ] 3.3 Recheck on real photos once there are more of them (`tools/pull_photos.py` → `real.json`)
