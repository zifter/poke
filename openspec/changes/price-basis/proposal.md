# Proposal

## Why

Collectors do not trust a single number without context and argue with sellers (needs analysis, §2.1). The data for
an explanation is already in the catalog on the device: the source, marketplace dates, CM low / avg30 / trend, TCGplayer market.

## What Changes

- In the card dialog, instead of the "CM: from … · average …" line and the hidden "Price dates", an expandable "What the price is based on" block:
  the source (pokemontcg.io or TCGdex) and the snapshot date, Cardmarket from / 30-day average / trend, TCGplayer market,
  which value the app's estimate takes (CM trend, CM average or TCGplayer converted), marketplace data dates,
  a "for reference" note.
- "Little data" marks (the estimate rests on one value, or the trend and the 30-day average differ more than twofold) and
  "old snapshot" (the snapshot is older than 45 days or the date is unknown). With a mark, the block is expanded right away.
- "Check" links: Cardmarket search, TCGplayer search, eBay sold listings. Only following a link, no requests
  to or parsing of marketplaces.
- New module `web/price-basis.js` in the service worker shell.

## Non-goals

- New price sources, eBay prices in the app, parsing marketplaces.
- Changing the estimate formula (`priceOf`).

## Capabilities

### Modified Capabilities

- `price-display` — the card dialog explains the price.

## Impact

`web/price-basis.js` (new), `web/app.js` (card dialog), `web/index.html` (styles), `web/i18n.js`, `web/sw.js` (cache v88),
test `tools/test_price_basis.py`.

## Compatibility

Only displays catalog data that is already on the device. IndexedDB, the protocol, sheets and the backend do not change.
In "no prices" mode the block is hidden together with the price table.
