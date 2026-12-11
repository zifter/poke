## Why

The owner buys cards in batches (CardTrader Zero: 166 cards of set 151 wait in the warehouse, another 384 are on the way),
while the app knows only "owned" and "missing". Bought but not received cards look missing:
on 2026-11-30 the missing list suggested 54 Kanto species that were already on the way as 151 singles.
We need a "bought, in transit" status and a simple path "a parcel arrived → scanned → the card is in the collection and binder".

## What Changes

- New `Incoming` sheet: a row per (order, card, variant) — `qty` ordered, `received` received,
  `order_id`, `shop`, `price_eur`, `eta`, `note`, `deleted` flag, `uid`, timestamps.
  Synced in the same `push`/`pull`, last-write-wins, like the wishlist.
- `incoming` store in IndexedDB (version 5).
- Adding to "in transit": bulk input with a "To collection / In transit" choice and an order name; a "Bought, in transit" button in the card dialog.
- Receiving: any way of adding a card to the collection (photo scan, search, bulk input, card dialog)
  closes the matching "in transit" row (by variant first, then any, older orders first).
  A "Received" button in the card dialog and "Received all" on an order.
- The "Wishlist" tab with a "Wishlist / In transit" switch: orders with count, total, date,
  the order's cards, row cancellation, copying.
- "In transit" counts as bought: the Pokédex (mark, and the "Missing" filter excludes such species), "Missing" and the set completion cost,
  the wishlist total, the purchase estimate (new species), the scan check line ("in transit: N").

## Non-goals

- Automatic import of CardTrader/Cardmarket orders (needs a personal API token) — pasting a list only.
- Parcel tracking and due-date notifications.
- Partial cancellation of a row's quantity (a row is cancelled whole; the extra is fixed by editing `qty` in the sheet).
- "In transit" entries in the activity log: the log records only the collection; receiving shows up as an add.

## Compatibility

- IndexedDB 4 → 5: only the new `incoming` store; existing data is not touched.
- Protocol: the client sends `incoming` next to `rows`; an old backend ignores the field and does not answer
  `pushed.incoming` — the rows stay unsent until the backend is updated. An old client does not send
  `incoming` and does not read it from `pull` — nothing changes for it.
- Sheet: new `Incoming` sheet, created on setup or on the first send. Existing sheets and columns do not change.

## Capabilities

### New Capabilities

- `incoming`: "in transit" cards — storage, sync, receiving on add, the orders screen, counting as bought.

### Modified Capabilities

None.

## Impact

- `src/Code.js`: `COLS.Incoming`, `incomingSheet_`, `pushIncoming_`, `rowToIncoming_`, `onEdit`, `push`/`pull` fields.
- `web/core.js`: store, `S.incoming`/`S.coming`, `addIncoming`, `cancelIncoming`, receiving in `addCards`.
- `web/net.js`: sending/receiving.
- `web/app.js`, `web/i18n.js`, `web/purchases.js`: screen, card dialog, bulk input, counting "in transit".
- `web/sw.js`: cache version. `tools/test_incoming.py`.
