## 1. Sheet

- [x] 1.1 `binderChoices` lists every live binder with `extra: 'behind' | 'end'`; `suggestTarget` never suggests an extra copy
- [x] 1.2 `allInto` for "All into <binder>"; every binder in the batch options and per-card pickers
- [x] 1.3 Hints in all nine dictionaries

## 2. Extra copies

- [x] 2.1 `binderSlots`: Pokédex extras (behind, fill an empty pocket, at the end), white-binder theme extras
- [x] 2.2 `slotQty`, `binderPages().extras`, `locate().behind`; flat and 3D badges; the binder tile
- [x] 2.3 `placeRow` accepts any live binder; the card dialog picker offers "<Pokédex binder> · extra copy"

## 3. Verification

- [x] 3.1 `tools/test_binders.py`, `tools/test_binder_sheet.py` (the owner's energy case, a Pokédex extra copy, 576 px screenshots)
- [x] 3.2 Deploy the PWA (v140); no backend change
