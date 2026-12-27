# Proposal

## Why

The app shows the price of every card but not which species are valuable in general. The owner wants one value per species,
derived from all of its cards, and a way to see the most and the least valuable species.

## What Changes

- Every species gets a value: the median price of all its cards in the catalog.
- Dex tiles show it, and a select orders the species: by number, most valuable first, least valuable first, by the dearest card,
  by the value of the user's own cards.
- The screen with all cards of a species starts with a block: the value and its place among all species, the dearest card, how
  many cards are expensive, the user's cards and their value, and how many prices are missing or old.

## Capabilities

### New Capabilities

- `species-value` — the value of a species and the order of the Dex by it.

## Impact

`web/species-value.js` (new, pure), `web/app.js`, `web/i18n.js` (exposes the display rate), `web/index.html` (styles), the nine
`web/i18n/*.js` dictionaries, `web/sw.js` (v144). Tests: `tools/test_species_value.py`.

## Compatibility

Computed on the device from catalog fields that are already there. No price collection, IndexedDB, protocol, sheet or backend change.
