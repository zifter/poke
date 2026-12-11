## Context

The collection already syncs offline-first: rows with `uid`/`updated_at` and a `dirty` flag
in IndexedDB, `push` with upsert by `uid` and last-write-wins, `pull` of rows with `synced_at > since`.
The wishlist repeats this mechanism so as not to introduce a second protocol.

## Goals / Non-Goals

**Goals:** wishlist data in the spreadsheet; adding and removing offline; one sync request;
compatibility with old sheets, an old client and an old backend.

**Non-Goals:** editing the priority and max price fields in the app, variants,
an activity log for the wishlist.

## Decisions

- **A row per card, `uid = "wish:" + card_id`.** Two devices that added the same card offline
  end up in one row and are resolved by time, without duplicates. An alternative with a random uid
  would need merging duplicates on the server.
- **Deletion is `deleted = TRUE`.** Like `qty = 0` in the collection: the deletion reaches other
  devices; adding again clears the flag and updates `added_at`.
- **The same `push`/`pull`.** The client sends `wishlist` next to `rows`; the server answers
  `wishlist: {accepted, conflicts}`. The client clears `dirty` only when this answer is present:
  if the PWA was updated before the backend, wishlist edits are not lost but wait.
- **The sheet is created lazily.** `setup_` creates the sheet in advance; `push_` creates it on the first
  non-empty send under the same lock; `pull_` without the sheet returns an empty list.
  The `card_id`, `number`, `uid` columns are text so that `001` does not become `1`.
- **Buying removes from the wishlist automatically.** `addCards` (card dialog, photo, list)
  after saving the collection removes the corresponding cards from the wishlist and says so.
  A button in the card dialog lets the user put the card back right away — for example, for another variant.
  A card added to the wishlist while it is already owned stays there with an "✓ Owned" mark
  and is not included in the purchase total.
- **IndexedDB version 3.** `onupgradeneeded` creates only missing stores;
  existing data is not touched.
- **Navigation of six tabs.** At widths up to 400px, 10px labels without side padding,
  so that all six fit at 360px.

## Risks / Trade-offs

- The row is the unit of last-write-wins: a `note` edit in the spreadsheet can be overwritten
  by a later toggle on a phone that has not received this edit yet. Same as the collection.
- The wishlist total uses the regular version's price (`priceOf` without a variant).
