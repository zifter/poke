## 1. Sheet and API

- [x] 1.1 `Incoming` sheet in `COLS`, created in `setup_` and on the first send, text `card_id`/`number`/`uid`/`order_id`
- [x] 1.2 `push`: upsert by `uid`, LWW, response `incoming: {accepted, conflicts}`; `pull`: rows with `synced_at > since`
- [x] 1.3 `onEdit` of the `Incoming` sheet: `uid` and timestamps

## 2. App

- [x] 2.1 IndexedDB 5, `incoming` store; `S.coming`, `S.comingDex`
- [x] 2.2 `addIncoming`, `cancelIncoming`, receiving in `addCards`; sync with confirmation
- [x] 2.3 Bulk input "In transit" with an order; "Bought, in transit" and "Received" in the card dialog
- [x] 2.4 "In transit" screen in the "Wishlist" tab: orders, "Received all", cancel, copy
- [x] 2.5 Counting "in transit": Pokédex, set missing list, wishlist, purchase estimate, scan check line
- [x] 2.6 Strings in `i18n.js` (ru/en), new SW cache version

## 3. Verification and release

- [x] 3.1 `tools/test_incoming.py`: server and client; all `tools/test_*.py`
- [x] 3.2 Upgrade from IndexedDB 4 to 5 on old data (`test_upgrade.py`)
- [x] 3.3 Backend deploy @22, then PWA v43 (2026-11-30); the owner pastes the order import
