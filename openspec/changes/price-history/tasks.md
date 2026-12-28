## 1. Backend

- [x] 1.1 Apps Script: product ids (`PriceIds`), the refresh from the exports, history files; pokemontcg.io only for cards without an id
- [x] 1.2 Worker: `GET` and `PUT /api/price-history/<set_id>`

## 2. App

- [x] 2.1 `web/price-history.js`: series, collection value, the chart; `setHistory` with IndexedDB
- [x] 2.2 The card dialog and the home page; nine dictionaries, landing pages; the offline shell (v144)

## 3. Verification

- [x] 3.1 `tools/test_market_prices.py`, `tools/test_price_history.py` (Node and Chrome, both themes, 320 px, offline, no prices)
- [x] 3.2 The refresh code run locally on the real exports of 2026-12-27 for 800 sampled cards
- [x] 3.3 Matching by name in `cel25c` and `me55c`: stubs and the real TCGdex answers of 2026-12-28

## 4. Release (at the owner's call, in this order)

- [ ] 4.1 `make push` and `make deploy` (Apps Script); no new scopes, triggers or Script Properties are needed
- [ ] 4.2 `make pwa` (the Worker endpoint and the app)
- [ ] 4.3 In about 3 days: `PriceIds` is filled, `market` and `history` have a date in the job status, `/api/price-history/me4` answers 200
