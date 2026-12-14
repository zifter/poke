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
- [x] 3.2 Android: the sheet as a bottom sheet after a binder page scan (the owner's check led to section 4)
- [x] 3.3 Deploy the PWA (v138); no backend change

## 4. Select, then Add (owner feedback)

- [x] 4.1 `web/binders.js`: the places are a radio group, a tap selects, the suggestion is preselected; the bottom bar
  has Cancel on the left and the primary "Add" on the right; Enter on a place adds it, arrows move the choice
- [x] 4.2 Several cards: the four options select, "Choose for each card" reveals the per-card pickers, "Add N cards" commits
- [x] 4.3 `sheet.eachNote` in all nine dictionaries; cache v139
- [x] 4.4 `tools/test_binder_sheet.py`: a tap only selects, Add commits, the bar order, per-card picks committed; light and dark
- [ ] 4.5 Deploy the PWA (v139); no backend change
