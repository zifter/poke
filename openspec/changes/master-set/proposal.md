# Proposal

## Why

The core of collectors builds master sets: every card of a set in all finishes, including Poké Ball and Master Ball
pattern, Cosmos, stamps. Competitors do not show or count these variants (needs analysis, §2.3, item 4).
Right now a collection row has four variants (`normal`, `holo`, `reverse`, `promo`), and only the regular and reverse have a price.

## What Changes

- Catalog (Apps Script): a new `finishes` job every 30 days takes from TCGdex the list of finishes of each card
  (`variants_detailed`: type, foil, stamps, subtype, size) — GraphQL, one request per set — and prices of special finishes
  (REST per card, only for cards with special finishes). The result is the `finishes` column at the end of the `Catalog` sheet.
  An empty `illustrator` is backfilled along the way.
- New `variant` values in collection and "in transit" rows: the finish key (`reverse.pokeball`, `reverse.masterball`,
  `holo.cosmos`, `holo.stamp-set-logo`, `holo.jumbo` …). The old `normal`, `holo`, `reverse`, `promo` do not change.
- Card dialog: choice of the card's finishes from the catalog with the price of each; the price table shows special finishes.
- The estimate (`priceOf`) for a special finish takes its price; no price — the card is "unpriced", not the regular version's price.
- Set screen: "base / master" progress and a "Master set" mode — tiles (card × finish) with an "owned" mark.
- Finish labels on all screens (collection, log, "in transit", gallery, links and trades).

## Non-goals

- Recognizing special finishes from a photo and Gemini: by the base card for now; the user picks the finish.
- "Grand master" progress (stamps, jumbo, early releases) — the data is already there; showing it is the next step.
- Finishes in the wishlist (a wishlist row stays per card).
- Price history of special finishes.

## Capabilities

### New Capabilities

- `master-set` — card finishes, their prices and master set progress.

## Impact

`src/Code.js` (`finishes` column, `finishes` job, TCGdex GraphQL), `web/finishes.js` (new), `web/app.js`,
`web/net.js`, `web/gallery.js`, `web/sharing.js`, `web/trade.js`, `web/i18n.js`, `web/index.html` (styles),
`web/sw.js` (cache v91); tests `tools/test_finishes.py`, `tools/test_master_set_upgrade.py`.

## Compatibility

- `Catalog` sheet: the `finishes` column is only appended at the end (after `illustrator`).
- Collection sheets (`Cards`, `Incoming`) and the personal Drive spreadsheet: columns do not change; new values in the text
  `variant` column. Rows with old values are not rewritten.
- Protocol: a new catalog field; collection rows have the same fields. The old PWA shows a new variant by its key
  and values it at the regular price; the new PWA with an old catalog does not show the master set.
- IndexedDB: a new field in catalog objects; same database version; unsent edits are kept.
- Release order: Apps Script (`make push`), then the PWA.
