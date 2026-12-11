## Why

In a shop, the owner wants to evaluate a booster from a photo: identify the set and the pack price, preferably offline, and add several boosters to compare which is more useful for the living dex. The previous `evaluate-pokemon-purchases` screen had three fixed slots with manual set choice, no photo, no pack count and no side-by-side comparison.

## What Changes

- Local set detection from a pack photo: the index `web/booster-index.json` (~190 KB) is built by `tools/build_booster_index.py` from open sources. Pack images are TCGplayer "Booster Pack" product images via the open mirror tcgcsv.com, set logos come from pokemon-tcg-data. Features are computed in plain JS (`web/booster-scan.js`): color profile, dHash of the whole pack and of the bottom strip with the logo over a grid of pack-shaped frames, set logo correlation normalized against other packs.
- A parallel Gemini request through the existing `generateWithFallback`: the set and the price of one pack from the price tag. Local candidates show immediately, the Gemini answer refines them; manual set choice is always available.
- The pack price is an editable field in euros: from the price tag in the photo (Gemini when online) or entered manually (owner's decision 2026-11-24).
- The market price of a pack is a reference next to the shop price, with the deviation in percent: the `Packs` sheet (Cardmarket, TCGplayer), refreshed by the backend every 30 days, history in `Prices` (`pack:<set_id>`).
- The "+ Add a booster to compare" button: photo or manual input (set, price, count). A comparison table based on `evaluateBooster`: per-pack averages over confirmed slots (cards with a new species, missing set cards, value at least), new species per €10, the best option.
- `evaluateBooster` is extended compatibly: an optional `opts` argument and an `expected` field; new `compareBoosters`.
- The comparison list is stored in the meta key `boosterCompare`; the three fixed slots of the old screen are replaced with a list of up to eight boosters.

## Non-goals

- Filling the pack price field with the market price.
- Recognizing Japanese, Korean and Chinese packs, boxes, ETBs, blisters and sleeved packaging as separate products.
- A rare and foil slot model for sets without published pull rates. Per-pack averages are computed only over confirmed slots.
- Saving photos, a photo queue, background retries.
- Syncing the comparison list between devices.
- Lot evaluation does not change.

## Compatibility

- **IndexedDB:** the database version does not change. The comparison list is stored in the existing `meta` store under the new key `boosterCompare` (`{v: 1, items: [...]}`). Without the key the list is empty; a corrupted value is discarded. The old screen kept slots only in memory, so there is nothing to migrate.
- **Sync protocol:** unchanged. Neither the list nor photos go to the server.
- **Sheet:** sheets and columns do not change.
- **Code:** `evaluateBooster(set, cards, dexQty)` returns the same fields. The new `expected` field and the `opts` argument are optional. The `generateWithFallback` signature does not change. The Gemini answer for a booster comes in the `cards` field, which this function already expects.
- **Offline shell:** the service worker cache version is bumped to `v26`. `booster-scan.js`, `booster-compare.js` and `booster-index.json` are added to the cache. The old cache is deleted on activation, as before.
- **Deploy order:** the backend does not change; publishing the PWA is enough.

## Capabilities

### New Capabilities

- `booster-photo-compare` — booster set detection from a photo (locally and via Gemini), pack price and comparison of several boosters.

### Modified Capabilities

None. The "Booster comparison" requirement from `evaluate-pokemon-purchases` is extended with a new screen; the odds formulas do not change.

## Impact

- New files: `web/booster-scan.js`, `web/booster-compare.js`, `web/booster-index.json`, `tools/build_booster_index.py`, `tools/test_booster_scan.py`.
- Changed: `web/purchases.js` (`expected`, `compareBoosters`), `web/app.js` (the booster screen is delegated to the module), `web/index.html` (styles), `web/sw.js` (cache v26), `tools/test_purchases.py`.

- Pack prices: new `Packs` sheet, optional `packs` field in pull, meta key `packs`; `pack:*` rows in `Prices` in the existing columns. Deploy: backend, then PWA.
