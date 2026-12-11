## 1. Empty pocket

- [x] 1.1 `texture` and `dropEmptyPockets` in `web/detect.js`, wired into `detectCards`, option `pockets: false`
- [x] 1.2 Threshold tuning on validation (`--part val --types binder`)
- [x] 1.3 Test `tools/test_detect.py`: an empty cell is removed, a card in a completed cell stays
- [x] 1.4 Final measurement on test (`pocket-v1.json`)
- [x] 1.5 Service worker `v76`

## 2. Verification

- [x] 2.1 `make test`
- [ ] 2.2 Real photos of binder pages with empty pockets (`binder-real`, the owner will send them)
- [ ] 2.3 Android
