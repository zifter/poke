## Why

The owner wants to keep a list of cards they plan to buy and, in a shop (often offline),
see it with prices and the total. The "all data in the spreadsheet" requirement means
that the wishlist lives in the Google Sheet, and the phone keeps a copy and syncs edits the same way
as the collection.

## What Changes

- A new `Wishlist` sheet in the spreadsheet: a row per card (`card_id`, name, set, number, rarity,
  `priority`, `max_price`, `note`, image, `added_at`, a `deleted` flag, `uid`, `updated_at`,
  `synced_at`). The sheet is created on setup or on the first wishlist send; existing sheets
  do not change.
- Wishlist sync in the same `push`/`pull` requests as the collection: upsert by `uid`,
  last-write-wins by `updated_at`, deletion is the `deleted` flag, not the row disappearing.
  A manual edit of the sheet gets timestamps and reaches the phone.
- An offline `wishlist` store in IndexedDB (database version 3) with unsent rows.
- A "To wishlist" / "In wishlist ✓" toggle button in the card dialog.
- A "Wishlist" tab: a list with image, price, an "✓ Owned" mark, the purchase total,
  sorting (most expensive, by set, newest), removal and copying the list.
- A card added to the collection in any way is automatically removed from the wishlist.

## Non-goals

- Editing `priority`, `max_price` and `note` in the app — only in the spreadsheet; the app
  shows them (max price and note) and keeps them.
- A wishlist by variant (holo/reverse) and quantity — one row per card.
- Wishlist entries in the activity log (Activity).
- Price drop notifications and budget-based purchase suggestions.
- Shared wishlists and access for other people.

## Capabilities

### New Capabilities

- `wishlist`: a list of wanted cards in the spreadsheet and offline on the phone, sync, the screen
  and actions in the card dialog.

### Modified Capabilities

None: the collection and sync work as before; the wishlist is added to the same requests.

## Impact

- `src/Code.js`: `COLS.Wishlist`, `wishlistSheet_`, `pushWishlist_`, `rowToWish_`, a branch in `onEdit`,
  the `wishlist` field in `push`/`pull` responses.
- `web/core.js`: the `wishlist` store, IndexedDB version 3, `setWish`/`toggleWish`/`unwish`,
  `mergeRemote`; `addCards` removes bought cards from the wishlist.
- `web/net.js`: sending and receiving wishlist rows.
- `web/app.js`, `web/index.html`: the tab, the screen, the button in the card dialog, the sixth navigation button.
- `web/sw.js`: a new shell cache version.
- `tools/test_wishlist.py`: server and local logic checks.
