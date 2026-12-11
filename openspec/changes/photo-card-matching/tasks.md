## 1. Matching by name

- [x] 1.1 Fuzzy comparison of the name and set code (`nameScore`, `setsNear`) in `web/core.js`
- [x] 1.2 `resolveItem`: mandatory name check, search by name in the set, by number and size, by name only; `warn`/`needsCheck`
- [x] 1.3 Review screen: the reason, automatic checking only for undisputed rows
- [x] 1.4 Tests `tools/test_phash.py` (logic) and the `tools/test_lookup.py` regression

## 2. Perceptual hash

- [x] 2.1 `web/phash.js`: 256-bit dHash of the artwork window, Hamming distance, nearest search, crop by `box_2d`
- [x] 2.2 `box_2d` in the Gemini prompt and schema
- [x] 2.3 `tools/build_phash.py`: the `web/phash.json` index from the pokemon-tcg-data dump and TCGdex promo sets; Python/JS parity
- [x] 2.4 `combineVisual`: confirmation, correction, search by image, reprints
- [x] 2.5 Tune the `VIS` thresholds on distorted catalog images (`test_phash.py --robust`)
- [ ] 2.6 Check on real photos of the owner's binder pages (task 4.3 of offline-collection-pwa)

## 3. Viewing the result

- [x] 3.1 Open the regular card dialog from photo and list input results. Check the thumbnail, name, chosen match and that the list is kept after closing.
