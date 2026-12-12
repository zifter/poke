## 1. Code

- [x] 1.1 DO: `expires`/`days` columns (idempotent), create validation, enforcement on read and trade, `x-share-expires`, `reissue`
- [x] 1.2 Worker: the edge cache never serves a copy past `x-share-expires`
- [x] 1.3 Apps Script: `CollectionShareExpiry`, enforcement in `readShare`/`submitTrade`/`shareIds`, `reissue`
- [x] 1.4 Share panel: expiry select, expiry date or "Expired" per link, Reissue with confirmation, 9 languages, `sw.js` v104
- [x] 1.5 Tests: `tools/test_share_expiry.py` (new), `tools/test_trade_requests.py`, `tools/test_sharing_ui.py`

## 2. After merge (owner)

- [ ] 2.1 `make pwa` from the current main
- [ ] 2.2 `make push` and `make deploy`
