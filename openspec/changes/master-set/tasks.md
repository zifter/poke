## 1. Catalog (Apps Script)

- [x] 1.1 `COLS.Catalog`: `finishes` at the end; finish key, tiers, finish price
- [x] 1.2 `finishes` job: GraphQL per set, REST for special finishes, daily limit, sheet copy, extra run
- [x] 1.3 An empty `illustrator` is backfilled from TCGdex

## 2. PWA

- [x] 2.1 `web/finishes.js`: column parsing, labels, prices, master set slots and progress
- [x] 2.2 Card dialog: finish choice, special finish prices; `priceOf` for finishes
- [x] 2.3 Set screen: "base / master", "Master set" mode
- [x] 2.4 Finish labels in the collection, log, "in transit", gallery, links and trades
- [x] 2.5 Strings in `web/i18n.js` (ru, en), styles, PWA cache v91

## 3. Verification and release

- [x] 3.1 `tools/test_finishes.py`: keys, tiers, prices, collection on stubs, an old-width sheet, idempotency
- [x] 3.2 `tools/test_master_set_upgrade.py`: data of the previous PWA version (main), unsent rows, old variants,
  the new catalog, a new finish next to an old row; Apps Script push/pull and a Drive sheet with a new variant
- [ ] 3.3 Release: `make push` (Apps Script), then `make pwa` — after merge, at the owner's call
