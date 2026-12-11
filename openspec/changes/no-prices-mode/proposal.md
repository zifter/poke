# Proposal

## Why

Some collectors collect "for fun", and market numbers on every screen annoy them (needs analysis,
§2.6: "a stock-exchange app kills the joy"). We need one switch that removes market prices everywhere.

## What Changes

- In settings, a "Prices" block with a "Hide prices" checkbox. Applies immediately, without a "Save" button.
- The `noPrices` value is stored in the shared settings (the `sharedSettings` document together with the Gemini key and model):
  with the legacy token sync it is carried to other devices encrypted; for a guest and with Google Drive it stays
  on the device.
- With the checkbox on, these are hidden: the price on tiles, the collection value and "by value" sorting on the home page,
  the price table, history and price links in the card dialog, the set value, the missing-cards estimate and price sorting in a set,
  the wishlist total and prices, the market estimate of "in transit" cards, the entry to "Purchase evaluation", price sorting in the gallery,
  the total in trade requests, the `market_price_eur` column in the CSV export.
- The user's own amounts stay: the purchase price in "in transit" and "up to" in the wishlist.
- The `/shared` page on this device reads the same viewer setting from IndexedDB (read only, without creating the database)
  and does not offer price sorting.

## Non-goals

- Passing the owner's choice into their `/shared` link for other viewers: this needs a new link field in Apps Script
  and the Worker — a separate change.
- Turning off price collection: the catalog and price snapshots do not change.

## Capabilities

### New Capabilities

- `price-display` — showing market prices and the "no prices" mode.

## Impact

`web/app.js`, `web/gallery.js`, `web/sharing.js`, `web/trade.js`, `web/shared.js`, `web/i18n.js`, `web/sw.js` (cache v87),
test `tools/test_no_prices.py`.

## Compatibility

A new optional `noPrices` field inside the encrypted shared settings document. An old app version
decrypts the document and ignores the field; if it saves the Gemini key, the document goes out without `noPrices`, and the checkbox
is cleared on other devices — prices are visible again, no data is lost. IndexedDB, sheets and the collection sync
protocol do not change.
