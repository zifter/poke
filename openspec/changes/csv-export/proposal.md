# Proposal

## Why

Collectors are afraid of losing their collection and want to move it between apps (needs analysis, §2.5:
export is paid in Collectr, Dex and TCG Collector). A guest keeps the collection only in the browser and needs a way
to take the data off the device. Export is the first step; the format is designed for import in a later change.

## What Changes

- In settings, an "Export to CSV" block with three buttons: collection, wishlist, "in transit". The file is built on the device
  from IndexedDB: works in guest mode, with Google Drive and offline.
- Format: UTF-8 with BOM, comma delimiter, CRLF lines, the first line is headers (RFC 4180). Text that
  a spreadsheet would take for a formula (`= + - @`) starts with an apostrophe.
- Keys for future import at the start of the row: `card_id` (exact catalog id), `set_code` + `number` (as in the
  "set code + number" search), then variant, condition and quantity. Columns are only appended at the end.
- New module `web/export.js` in the service worker shell.

## Non-goals

- CSV import (own format and others: Collectr, Dex, TCGplayer) — a separate change.
- Exporting binders, the log and price history.
- Sending the file to a server or Drive: download to the device only.

## Capabilities

### New Capabilities

- `collection-export` — exporting the collection, wishlist and "in transit" cards to CSV.

## Impact

`web/export.js` (new), `web/app.js` (settings block), `web/i18n.js`, `web/sw.js` (cache v86, file in the shell),
test `tools/test_export.py`.

## Compatibility

Only reads local data. IndexedDB, the sync protocol, sheets and the backend do not change.
