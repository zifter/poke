# Proposal

## Why

A set collector checks the list right before a show: the regular card is already owned, but a reverse or a second copy is
still needed (research NEEDS_2, recommendation 2). Today a wish is "this card", and any added copy removes it.

## What Changes

- A wish can say which variant is wanted — any (default), normal, holo, reverse, or a special finish key the catalog lists for
  the card (`reverse.masterball` …) — and how many copies are needed (1–99).
- The remaining count drops only when a matching copy is added (scan, the card dialog, receiving an order); the last matching
  copy removes the wish. Copies of another variant leave it untouched.
- Card dialog: for a wished card, a "Wanted" editor (variant select and count), saved offline on change; the wished variant is
  preselected for "+1". The wishlist tab shows "Wanted: 2 × reverse holo · Master Ball", copies owned in that variant, and
  counts the total by the wished variant's price × copies still needed. The existing max price ("up to") stays.
- CSV export: `variant` and `quantity` columns appended at the end of the wishlist file.

## Non-goals

- Several wishes per card (one row per card stays: `wish:<card_id>`), conditions or languages in a wish.

## Capabilities

### Modified Capabilities

- `wishlist` — variant and quantity in a wish.

## Impact

`web/core.js` (wish rows, counting on add), `web/app.js` (card dialog editor, wishlist tab), `web/export.js`, `web/index.html`
(styles), `web/i18n/*.js`, `web/sw.js` (cache v107), `worker/google-collection.js` (Drive sheet columns), `src/Code.js`
(Apps Script sheet columns), tests `tools/test_wishlist.py`, `tools/test_wishlist_ui.py`, `tools/test_export.py`.

## Compatibility

- IndexedDB: no new store or version; `variant` and `qty` are optional fields. A row without them means "any variant, 1".
- Sync protocol: the fields are optional; old clients ignore them and keep them in pulled rows (rows are spread on edit).
  An old client still removes a wish on any added copy — its previous behavior.
- Sheets: `variant` and `qty` are appended at the end of Wishlist in both the Drive sheet (Worker) and the Apps Script sheet. An
  old Drive header is extended in place on the next sync (only these two names, only when the cells are empty; any other mismatch is
  still `sheet-layout`). Apps Script rewrites the header with the full column list on push, as for every sheet. No data is overwritten,
  so no backup is needed.
- Deploy: Worker and Apps Script first, then the PWA with a new cache version.
