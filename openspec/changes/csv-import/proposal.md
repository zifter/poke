# Proposal

## Why

A collector who comes from another app has hundreds or thousands of cards recorded there. Retyping them is the main reason not to
move. The `csv-export` change left import, of our own format and of others, to a separate change: this one.

## What Changes

- "Import from CSV" in settings and on the empty home screen. The format is detected from the header row; the file is read on the
  device, offline, and is never uploaded.
- Recognised layouts: our own export, Collectr, TCGplayer app, TCG Collector, PriceCharting, Dragon Shield, Sorted. For any other
  CSV the user says which column is which.
- A preview before anything is written: copies to add, new cards, extra copies, copies already there, rows to check. Rows that
  do not match exactly one card and finish are listed with the reason; the user picks a card or skips them.
- Quantities: by default the file is a full list and cards are topped up to it, so a repeated import adds nothing. "Add all copies"
  is the alternative.
- Undo of an import, right away or later.
- The collection export gets the last column `binder_id`, so that a round trip keeps cards in their binders.

## Non-goals

- Importing a wishlist or orders on the way (such files are recognised and refused with an explanation).
- Unpacking ZIP files, reading spreadsheets (XLSX), sealed products, graded cards as graded.
- Layouts that could not be confirmed: see design.md, "Not supported".

## Capabilities

### New Capabilities

- `collection-import` — importing a collection from CSV files.

### Modified Capabilities

- `collection-export` — the `binder_id` column.
- `recently-added` — imports are not purchases (described in `collection-import`).

## Impact

`web/import.js` (parsing, matching, plan), `web/import-ui.js` (screens), `web/core.js` (`changeCards`), `web/additions.js`,
`web/export.js`, `web/app.js`, `web/index.html`, `web/i18n/*`, `web/sw.js` (v146); tests `tools/test_import.py`, fixtures
`tools/import_fixtures/`.

## Compatibility

No new IndexedDB stores or fields, no protocol, sheet or backend changes. An import is an ordinary `batch` entry of the activity log and
its undo an `edit` entry, both known to every released version; only the group id marks them. An older app on another device shows
them as ordinary changes. The PWA alone is deployed.
