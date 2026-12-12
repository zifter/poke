# Proposal

## Why

Collectors compare two reference points for a card: what it is listed at now and what it trends at (research NEEDS_2,
recommendation 1). Both values are already in the catalog on the device (`cm_low`, `cm_trend`, `cm_rev_trend`, `cm_avg30`,
TCGplayer market, special finish prices), but the app shows one estimate and hides the rest in the "What the price is based on"
panel. The comparison is also missing for the whole collection.

## What Changes

- A price range for one exact printing: "Listings from €X · Trend €Y" built only from that printing's own fields.
  - Base printing (normal / holo / promo): Cardmarket low and trend (the 30-day average when there is no trend).
  - Reverse: the reverse trend only. The catalog has no reverse low; the base low or trend is never used for reverse.
  - A special finish (`reverse.pokeball` …): its own Cardmarket low and trend from the `finishes` column.
  - Without Cardmarket: one TCGplayer market number (converted, original USD value shown in the card dialog).
  - One value — one labeled number. Low above trend — two named numbers, never a range.
- Card dialog: a range panel for the printing chosen in the variant picker (market · variant, the named numbers, the 30-day
  average apart, source and snapshot date as in the price basis panel); each owned row shows the range of its own printing.
- Set and master set tiles: a compact "€0.05–€0.61" only when low ≤ trend, otherwise short named numbers; the full text
  goes to the accessible label.
- Home: collection totals by lowest listings and by trend over the same copies, with coverage
  ("both prices for N of M copies; K trend only; J without a price"). One-price copies never become a zero bound.
- New module `web/price-range.js` in the service worker shell; strings in all 9 dictionaries.

## Non-goals

- New catalog fields or sources (reverse low, TCGplayer low/mid/high), a larger snapshot — 0 extra bytes in this step.
- Changing the existing estimate (`priceOf`) or the "≈ total" value.

## Capabilities

### Modified Capabilities

- `price-display` — a range by exact printing on cards, tiles and collection totals.

## Impact

`web/price-range.js` (new), `web/app.js`, `web/index.html` (styles), `web/i18n/*.js`, `web/sw.js` (cache v106),
tests `tools/test_price_range.py`, `tools/test_no_prices.py`.

## Compatibility

Display only, from catalog data already on the device. IndexedDB, the sync protocol, sheets and the backend do not change.
The display currency (EUR/USD/GBP/PLN) applies to all amounts; "no prices" mode hides the panel, tile ranges and both totals.
