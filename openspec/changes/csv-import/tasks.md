## 1. Logic

- [x] 1.1 `web/import.js`: decoding, CSV, layouts, matching, plan and undo
- [x] 1.2 `core.changeCards`: one transaction for rows and log entries
- [x] 1.3 `web/export.js`: the `binder_id` column; `web/additions.js`: imports are not sessions

## 2. Interface

- [x] 2.1 Choosing a file, the total with one button, skipped rows, picking a card, columns of an unknown layout, undo
- [x] 2.2 Settings row, empty home screen, log titles; all nine dictionaries; the offline shell (v147)

## 3. Verification

- [x] 3.1 `tools/test_import.py`: a fixture per layout, the logic in Node, the flow in Chrome (both themes, offline, 320 px)
- [x] 3.2 `tools/test_export.py`, `tools/test_additions.py`
- [ ] 3.3 Deploy the PWA; no backend change
