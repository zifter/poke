# Proposal

## Why

Prices in euros and dollars are inconvenient in the UK and Poland — waves of the public launch (needs analysis,
§2.9). We need conversion at an open official rate that also works offline.

## What Changes

- Once a day (hourly `tick`, at most every 20 hours) Apps Script takes ECB rates (`eurofxref-daily.xml`: USD, GBP, PLN),
  stores them in the Script Property `FX`
  and returns them as the `fx` field in the catalog snapshot (`/api/catalog`, `pushCatalog`, `doGet`) and in pull. A source failure does not erase
  the previous rate.
- The PWA saves `fx` in meta; settings get a currency choice: EUR (default), USD, GBP, PLN, with the rate date and
  source. The choice is stored in the shared settings (`currency`) next to `noPrices`.
- Amounts in euros (tiles, collection, set, wishlist and "in transit" value, purchase estimates, trades) are shown in the display
  currency. Marketplace values in the card dialog stay in their currency (Cardmarket — euros, TCGplayer — dollars); the estimate
  gets "≈ amount at the rate".
- TCGplayer → euro conversion for cards without Cardmarket takes the USD rate from the snapshot instead of the constant 0.92.
- No currency rate yet — amounts in euros and a hint in settings.

## Non-goals

- Entering amounts (purchase price, lot price, wishlist "up to") in the chosen currency: input and storage stay in euros.
- Other currencies, including RUB (owner's decision: the ECB does not publish the ruble, we don't add other sources);
  rate history; paid rate APIs.

## Capabilities

### Modified Capabilities

- `price-display` — display currency.

## Impact

`src/Code.js` (rates, `fx` field in the snapshot and pull), `web/i18n.js` (`fmtMoney` with the display currency, `fmtSourceMoney`),
`web/net.js` (saving `fx`), `web/app.js` (settings, card dialog, USD rate), `web/sw.js` (cache v90);
test `tools/test_currency.py`.

## Compatibility

- Protocol: a new optional `fx` field in the catalog snapshot and pull. The old PWA does not read it. The new PWA with the old
  backend gets no `fx`: the previous rate snapshot or euros remain.
- Shared settings: optional `currency` field; a document without it means euros.
- IndexedDB: new key `fx` in `meta`, same database version. Sheets do not change (rates live in Script Properties).
- Cloudflare: the Worker and Cron do not change; the snapshot grows by a hundred bytes.
- Release order: Apps Script (`make push`), then the PWA.
