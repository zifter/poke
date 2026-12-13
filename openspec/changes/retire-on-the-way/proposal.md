## Why

The owner retired the "On the way" (in transit) feature: after the Scan > List toggle was removed, the remaining
"Bought, on the way" button, the Wishlist "On the way" tab, the tile badges and the Pokédex marks only added noise.

## What Changes

- Remove the card dialog "Bought, on the way" button, the "On the way: N" block and the "Received" mode of the main button.
- Remove the Wishlist "Wishlist / On the way" switch and the orders screen (Received all, cancel, received orders).
- Remove the tile border and badge, the Pokédex and dex-group marks, the "on the way" counts in the wishlist, review and set
  "Missing" filters, and the in-transit share of the purchase evaluation.
- Adding a card no longer "receives" in-transit rows; the rows are never changed by the app.
- Remove the client code (`addIncoming`, `cancelIncoming`, `receiveIncoming`, `inTransit`, `plannedDex`, `S.coming`,
  `S.comingDex`), its styles, two unused colour tokens and 24 dictionary keys in all nine languages; drop "orders on the way"
  from the landing text.
- Keep the data: the IndexedDB `incoming` store, push/pull of `incoming`, the `Incoming` sheet (Apps Script and Drive),
  moving to another device, and the "In transit" CSV export, which Settings offers only while some row is still in transit.

## Capabilities

### Modified Capabilities

- `incoming` — the interface no longer shows or creates "in transit" rows; stored rows are kept, synced and exported.

## Impact

`web/app.js`, `web/core.js`, `web/booster-compare.js`, `web/index.html`, `web/theme.css`, dictionaries and landing pages,
`README*`, `DESIGN.md`, tests. No storage, protocol or sheet changes; the `web/sw.js` cache version is bumped.
