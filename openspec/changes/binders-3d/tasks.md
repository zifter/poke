## 1. Data and sync

- [x] 1.1 `Binders` sheet, `Cards.binder_id`/`binder_slot` columns at the end, kept with the old PWA, `editBinders_`, log
- [x] 1.2 IndexedDB v4 (`binders`), push/pull with confirmation, auto-sync and the unsent counter
- [x] 1.3 Tests `tools/test_binders.py`, upgrade v1–v3 → v4 in `tools/test_upgrade.py`

## 2. Layout and interface

- [x] 2.1 `web/binders.js`: Pokédex/Set/Free rules, pages, card slot, per-generation presets
- [x] 2.2 "Binders" screen on the home page, editor, binder picker and slot caption in the card dialog
- [x] 2.3 `web/binder3d.js`: three.js from `web/vendor`, page flipping, swipe, pocket tap; flat fallback spread
- [x] 2.4 Test `tools/test_binders_ui.py`; 3D checked with a SwiftShader frame

## 3. Verification and release

- [ ] 3.1 Android: 3D, swipe, performance, offline
- [x] 3.2 Backend deploy (@19), then PWA (v29); the `Binders` sheet appears after the first sync with binders

## 4. Physical Gen 7–9 layout and the themed binder

- [x] 4.1 Update presets and assignment rules on add, scan and receiving cards
- [x] 4.2 Check offline and the upgrade from the old layout, keep backups, migrate live data and publish PWA v51
