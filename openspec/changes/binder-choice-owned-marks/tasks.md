## 1. Binder sheet

- [x] 1.1 `web/binders.js`: `binderChoices`, `suggestTarget`, `planBinders`, `chooseBinders` (one card and a batch)
- [x] 1.2 `web/core.js`: `addCards` places a chosen `target` (`''`, `keep`, `dex` with `replace`, a set or free binder uid)
- [x] 1.3 `web/app.js`: the card dialog and "Add checked" ask through the sheet; no sheet without binders
- [x] 1.4 Dictionaries for all nine languages

## 2. Owned marks

- [x] 2.1 Tiles, master-set tiles, scan rows, the card dialog pill, Pokédex entries
- [x] 2.2 Binder viewer: flat pockets and the 3D canvas pages
- [x] 2.3 `--on-ok` token in both palettes

## 3. Verification

- [x] 3.1 `tools/test_binders.py` (suggestion and placement), `tools/test_binder_sheet.py` (real app, light and dark, screenshots)
- [ ] 3.2 Android: the sheet as a bottom sheet, one-tap add after a binder page scan
- [ ] 3.3 Deploy the PWA (v138); no backend change
