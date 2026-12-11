## 1. Rates

- [x] 1.1 Apps Script: ECB (USD, GBP, PLN) once a day into `FX`; a source failure does not erase the rate
- [x] 1.2 `fx` field in the catalog snapshot (`publicCatalog_`) and in pull

## 2. PWA

- [x] 2.1 `fx` in meta; currency choice in settings, `currency` in the shared settings
- [x] 2.2 `fmtMoney` in the display currency; marketplace values in the card dialog unconverted, estimate "≈ at the rate"
- [x] 2.3 USD rate from the snapshot for TCGplayer conversion
- [x] 2.4 Strings in `web/i18n.js` (ru, en), PWA cache v90

## 3. Verification and release

- [x] 3.1 `tools/test_currency.py`: parsing, once a day, source failure, snapshot and pull, conversion, Chrome
- [ ] 3.2 Release: `make push` (Apps Script), then `make pwa` — after merge, at the owner's call
