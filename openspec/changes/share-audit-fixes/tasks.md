## 1. Code

- [x] 1.1 Apps Script `shareIds` and the revoke report; Worker id list, `/api/shared/legacy-revoked`, revoke-aware cache
- [x] 1.2 Share panel notes (`share.visible`, `share.nameHint`) in all 9 languages
- [x] 1.3 Short codes only; old direct links via the `x-share-link` header with a switch to the short code; 404 for foreign ids
- [x] 1.4 Catalog-only `image` in the DO, the Worker and Apps Script
- [x] 1.5 Tests: `tools/test_legacy_share.py`, `tools/test_share_links.py`, `tools/test_trade_requests.py`, `tools/test_sharing_ui.py`

## 2. After merge (owner)

- [ ] 2.1 `make pwa` (the Worker and the PWA) from the current main
- [ ] 2.2 `make push` and `make deploy` (Apps Script)
