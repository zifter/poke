## 1. Wishlist by variant and quantity

- [x] 1.1 `web/core.js`: optional `variant` / `qty`, matching copies lower the count on add, `setWishSpec` offline
- [x] 1.2 Card dialog editor (variant, count), wished variant preselected; wishlist tab line, totals by variant price × copies
- [x] 1.3 Worker Drive sheet: columns appended, old header extended in place; Apps Script: columns appended, manual edits of them sync
- [x] 1.4 CSV export: `variant`, `quantity` appended at the end
- [x] 1.5 Strings in all 9 dictionaries, styles, PWA cache
- [x] 1.6 Tests: `tools/test_wishlist.py`, `tools/test_wishlist_ui.py`, `tools/test_export.py`
- [ ] 1.7 Release: `make push` / `make deploy` and the Worker first, then `make pwa` (after merge, at the owner's call)
