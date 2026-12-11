## 1. Sheet and API

- [x] 1.1 The `Wishlist` sheet in `COLS`, created in `setup_` and on the first send, text `card_id`/`number`/`uid`
- [x] 1.2 `push`: wishlist upsert by `uid`, last-write-wins, the `deleted` flag, the response `wishlist: {accepted, conflicts}`
- [x] 1.3 `pull`: wishlist rows with `synced_at > since`; without the sheet — an empty list
- [x] 1.4 `onEdit` of the `Wishlist` sheet: `uid` by card and timestamps

## 2. App

- [x] 2.1 IndexedDB version 3, the `wishlist` store, loading on start
- [x] 2.2 Local `setWish`/`toggleWish`/`unwish`, monotonic `updated_at`, the unsent counter
- [x] 2.3 Sync: sending with confirmation, receiving with last-write-wins, resetting local data
- [x] 2.4 The "To wishlist" / "In wishlist ✓" button in the card dialog
- [x] 2.5 The "Wishlist" tab: prices, purchase total, "✓ Owned", sorting, removal, copying
- [x] 2.6 Buying removes the card from the wishlist (dialog, photo, list) with a message
- [x] 2.7 Six tabs at 360px, a new service worker cache version

## 3. Verification

- [x] 3.1 `tools/test_wishlist.py`: server (sheet, LWW, deletion, retry, pull, onEdit, token) and client; all offline `tools/test_*.py` tests pass
- [x] 3.2 An isolated setup in headless Chrome at 360px: the tab, total, "✓ Owned", the card dialog
- [ ] 3.3 After deploying the backend and the PWA: `setup` creates the sheet, an edit from the phone appears in `Wishlist`, an offline add goes out when the network appears (Android)
