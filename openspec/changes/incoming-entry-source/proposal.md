# Proposal

## Why

The owner is entering a separately bought lot of about 1000 cards while a parcel of 910 cards is still on the way, and some cards are in
both. Versions before v131 marked such a parcel card as received. Since `retire-on-the-way` the app never does, but it also shows
nothing about the parcel and cannot receive it. The owner needs to see duplicates at once and to say where each copy came from.

## What Changes

- Entering a card that is on the way offers a choice: a separate card (the default) or from the parcel. A separate card leaves the
  order open; a card from the parcel closes it. This applies to the card dialog, Scan > List and the photo scanner.
- The same places show what is already on the way: this very card and, separately, other cards of the same species.
- The "On the way" orders screen with "Received" and "All received" is back inside Wishlist, only while there are orders.
- Not restored, by the owner's decision: creating orders in the app, tile and Dex marks. Also not restored: cancelling orders and
  counting them in "Missing" filters, the wishlist and purchase evaluation.

The owner chose this reduced version; it partly supersedes `retire-on-the-way`.

## Capabilities

### Modified Capabilities

- `incoming` — in-transit rows are shown on entry and received on request.

## Impact

`web/core.js`, `web/app.js`, `web/index.html` (styles), the nine `web/i18n/*.js` dictionaries, `web/sw.js` (v143).
Tests: `tools/test_incoming.py`, `tools/test_incoming_ui.py`, `tools/test_sync_edits.py`.

## Compatibility

No new IndexedDB stores or fields and no protocol, sheet or backend change: only the existing `received` field is written, as versions
before v131 did. Open rows stay open after the update.
