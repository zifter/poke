## 1. Local pack index

- [x] 1.1 `tools/build_booster_index.py`: list of booster sets, TCGplayer pack images (tcgcsv), pokemon-tcg-data logos, logo normalization (no pack prices). Check set coverage and index size.
- [x] 1.2 `web/booster-scan.js`: pack features (color, dHash of the logo strip and the whole pack) via integral images, frame grid, logo search, `matchBooster`. Check Python/JS feature parity (`tools/test_booster_scan.py`).
- [x] 1.3 Tune weights and check top1/top3 on distorted photos of index packs and on sleeved boosters with different artwork (`test_booster_scan.py --robust`).
- [ ] 1.4 Check on real photos of packs in a shop (the agent has no real photos).

## 2. Gemini and price

- [x] 2.1 Prompt and schema for a booster via `generateWithFallback` without changing the signature. Parse the set name, code and price from the price tag. Merge with local candidates. Check parsing and merging in tests.
- [x] 2.2 Editable pack price: from the price tag (Gemini, only into an empty field) or manual; offline or without a price tag — ask to enter it manually. Market pack prices removed at the owner's decision.
- [ ] 2.3 Check a Gemini request with a real key on a pack photo with a price tag.

## 3. Comparison

- [x] 3.1 Compatible extension of `evaluateBooster` (`opts`, `expected`) and `compareBoosters`. Check the old fields, per-pack averages, the best option, missing price and slot model (`tools/test_purchases.py`).
- [x] 3.2 Screen: "+ Add a booster to compare" (photo or manual), booster cards, comparison table. Check in headless Chrome manual adding, an offline photo and persistence after reload (`tools/test_booster_ui.py`).

## 4. Storage and upgrade

- [x] 4.1 List in the meta key `boosterCompare` without a new IndexedDB version. Discard corrupted records. Bump the service worker cache to v26 and add the new files to the shell.
- [x] 4.2 Check the upgrade from past IndexedDB versions on old data (`tools/test_upgrade.py`) and the whole `make test` suite.
- [ ] 4.3 Deploy: the backend does not change; publish only the PWA (`make pwa`) — done by the owner or by an agent at their request.

## 5. Market reference for the pack price

- [x] 5.1 Backend: `Packs` sheet, `packs` job every 30 days (Cardmarket exports, tcgcsv), `pack:*` history in `Prices`, `runPacks`, menu item; test `tools/test_packs.py`
- [x] 5.2 Pull returns `packs`, the PWA keeps meta `packs`, the screen shows the reference and "Price vs market"; checked in `tools/test_booster_ui.py`
- [ ] 5.3 Backend deploy, then PWA; run `runPacks` and check the `Packs` sheet

## 6. Price for the whole package (2026-11-26)

- [x] 6.1 Choice "Price for: all N / 1 booster" (`priceFor` in `boosterCompare`, old records — `pack`), booster price = price / N; Gemini returns `packs` and the price of the whole package. Checked in `tools/test_booster_ui.py`, `tools/test_booster_scan.py`
- [ ] 6.2 Check a photo of a bundle with a price tag on a phone
- [x] 6.3 Booster price ≤ 70% of market — "check it", ≤ 50% — "likely fake" (`priceRisk`), mark in the table; `tools/test_booster_ui.py`
