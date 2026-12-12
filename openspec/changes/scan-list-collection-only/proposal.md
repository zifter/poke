## Why

On a real Android phone the owner could not switch away from the "To collection / On the way" toggle in Scan > List and
asked to remove "On the way" from that screen. The toggle and its Order / Shop / Expected fields made the common case
(paste a list, add it to the collection) heavier, and toggling it left the Scan mode chips without click handlers.

## What Changes

- Scan > List always adds checked rows to the collection: no target toggle, no order fields, a shorter hint.
- Remove the translation keys used only by that toggle; reword the empty "In transit" hint that pointed to it.
- Stored "in transit" rows, their sync, the Incoming sheet, the "In transit" screen, receiving, the card dialog
  "Bought, on the way" button, badges, Pokédex counts and the CSV export stay unchanged until the owner decides.

## Capabilities

### Modified Capabilities

- `incoming` — bulk input no longer creates "in transit" rows (a new requirement superseding the bulk part of `incoming-orders`).

## Impact

`web/app.js`, `web/index.html` (unused `.order-fields` styles), all nine dictionaries, `tools/test_incoming_ui.py`,
`web/sw.js` cache version. No storage, protocol or sheet changes; existing rows keep working.
