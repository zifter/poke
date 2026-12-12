## 1. Card backs

- [x] 1.1 `tools/build_backs.py` → `web/backs.json` (official English back, 0°/180°; `--extra` for local scans)
- [x] 1.2 `withBacks`, `backDistance`, drop before matching in `matchDetections`; thresholds from the web binder set
- [x] 1.3 Test `tools/test_binder_recog.py` (a synthetic back pattern, a mismatched grid, no file)

## 2. Two-page spreads

- [x] 2.1 `splitPages` and per-page grid completion in `web/detect.js`
- [x] 2.2 Second selection pass beyond the best-600 pool; second-pass frames kept only within 72
- [x] 2.3 Test in `tools/test_detect.py` (a spread with a shifted page, an empty pocket on each)

## 3. Frames over two cards

- [x] 3.1 `splitQuad`, `splitFrame`; only frames uncertain after matching, only on photos with several frames
- [x] 3.2 Test with two foreshortened catalog cards (skipped without the image cache)

## 4. Basic energies

- [x] 4.1 `tools/build_energy.py` → `web/energy.json`; `withEnergy`, `energyRefine`
- [x] 4.2 Test: re-ranking by color, only for energies, reprints keep the order

## 5. Speed and verification

- [x] 5.1 Shortlist for the side adjustment, early exit in the JS combined distance, off-size fallback frames
- [x] 5.2 Synthetic set, the owner's real photos, the web binder set (local), browser and phone emulation before/after
- [x] 5.3 Service worker `v110`, `recog_bench.py`/`browser_bench.py` load the new files
- [ ] 5.4 The owner's own binder photos (`binder-real`)
- [ ] 5.5 Android
