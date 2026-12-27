# Proposal

## Why

The owner wants to see how prices moved over the last 3 months. Today a price is refreshed every 30 days, the history is visible only
with the owner's token, and two thirds of the catalog (13,837 of 21,019 cards) take prices from pokemontcg.io, whose Cardmarket values
are dated from November 2025 to July 2026 and TCGplayer ones mid-October 2026. A chart of such prices would be a false flat line.

## What Changes

- Prices come from the open daily exports: the Cardmarket price guide (EUR) and TCGplayer prices from tcgcsv.com (USD), every 3 days.
  TCGdex is asked once per card for the product ids. pokemontcg.io stays only for cards without a product id, every 30 days.
- Every refresh adds a point to a price history file per set in R2; points older than 3 months are dropped.
- A public endpoint `GET /api/price-history/<set_id>`.
- A price chart in the card dialog for everyone, without a token and without an expand step; saved files work offline.
- The value of the collection over 3 months on the home page.

## Capabilities

### New Capabilities

- `price-history` — history files, the endpoint, the card chart and the collection value.

### Modified Capabilities

- `card-catalog` — the price source and the refresh period.
- `price-display` — a price is "old" after 30 days instead of 45.

## Impact

`src/Code.js` (jobs `priceIds`, `market`, `history`; `stepFallback_` is removed), `worker/index.js`, `web/price-history.js` (new),
`web/net.js`, `web/app.js`, `web/index.html`, `web/price-basis.js`, the nine dictionaries and landing pages, `web/sw.js` (v144).
Tests: `tools/test_market_prices.py`, `tools/test_price_history.py`.

## Compatibility

- Sheets: one new sheet, `PriceIds`; `Catalog` columns do not change; `Catalog` is copied to `Catalog_backup_prices` before the first refresh.
  The `Prices` sheet and the `history` action stay, so an older installed app still shows the old snapshots.
- IndexedDB: new `meta` keys only. A new app with an old backend gets 404 and says there is no history yet.
