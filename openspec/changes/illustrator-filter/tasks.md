## 1. Catalog

- [x] 1.1 `COLS.Catalog`: `illustrator` at the end; `ensureCatalogDexColumns_` checks all appended columns
- [x] 1.2 Catalog import: `artist` for new cards and known cards with an empty value, row timestamps, one extra pass
- [x] 1.3 TCGdex promos: `illustrator`

## 2. PWA

- [x] 2.1 `artist:` search; "Illustrators" section in the Pokédex; link in the card dialog
- [x] 2.2 The field from the previous snapshot is kept if the new one did not send it
- [x] 2.3 Strings in `web/i18n.js` (ru, en), PWA cache v89

## 3. Verification and release

- [x] 3.1 `tools/test_illustrator.py`: old sheet, backfill without overwriting, row timestamps, idempotency, search, groups
- [x] 3.2 `tools/test_thematic_dex.py`: pull from the old sheet sees the new column at the end
- [ ] 3.3 Release: `make push` (Apps Script), then `make pwa` — after merge, at the owner's call
