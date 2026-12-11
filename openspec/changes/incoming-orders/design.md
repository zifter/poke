## Context

The wishlist and binders already sync the same way: rows with `uid`/`updated_at`/`dirty` in IndexedDB,
upsert by `uid` and last-write-wins on the server, deletion by flag. "In transit" repeats this mechanism.

## Decisions

- **A separate sheet, not a column in `Cards`.** One card can be in several orders
  (2026-11-30: Doduo MEW 084 in two CardTrader orders), each with its own price and date. The old PWA does not send
  a column in `Cards` — it would have to be protected like `CARD_LATE`; a separate sheet does not touch the collection.
- **`uid = inc:<order_id>:<card_id>:<variant>`.** Adding the same card to the same order again
  increases `qty` instead of multiplying rows; two devices converge on one row.
- **`qty` and `received` instead of a status.** In transit = `qty − received` with `deleted = FALSE`.
  The row stays in the sheet as order history (what was bought and for how much).
- **Receiving is a side effect of `addCards`**, like removing from the wishlist. Scanning an arrived parcel is no
  different from a regular add: the card goes into the collection (and into a binder if the species slot is empty —
  the `binder: 'auto'` rule), and the "in transit" row closes. Order: first a row of the same variant,
  then any; within that, older `added_at` first.
- **"In transit" = bought, for planning.** `S.coming` (card_id → copies in transit) and `S.comingDex`
  (species → copies in transit) are counted where "what to buy next" is decided; "owned" and the collection value are
  computed from `Cards` only.
- **The screen lives inside the "Wishlist" tab.** A seventh tab does not fit at 360px; the wishlist and "in transit"
  are two stages of one purchase.

## Risks / Trade-offs

- Row-level LWW: receiving on the phone and editing `qty` in the sheet at the same time — the later one wins.
- A scanned card of another variant closes a row with a different variant (otherwise a holo scan would not close a regular one).
