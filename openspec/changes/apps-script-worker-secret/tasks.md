## 1. Code

- [x] 1.1 `src/Code.js`: `workerKeyOk_`, `catalogSnapshot`, closed snapshot GET, `readShare`/`submitTrade` with the secret, `null` in `doPost`, `literalRow_`
- [x] 1.2 `worker/index.js`: `/api/shared/legacy/…`, snapshot by POST with the secret and fallback GET, `/api/photo` (order of checks, `PHOTO_LIMIT`, negative cache, `SYNC_TOKEN_SHA256`)
- [x] 1.3 `web/shared.js`, `web/training.js`, SW v101
- [x] 1.4 Tests: `test_legacy_share.py`, `test_trade_requests.py`, `test_catalog_push.py`, `test_mirror.py`, `test_training.py`, `test_wishlist.py`

## 2. After merge (owner)

- [ ] 2.1 `make pwa`, then `make push` + `make deploy`
- [ ] 2.2 Check that the Script Property `CATALOG_PUSH_TOKEN` equals the Worker secret
- [ ] 2.3 Optional: `printf %s "$SYNC_TOKEN" | shasum -a 256` -> `wrangler secret put SYNC_TOKEN_SHA256` (then `/api/photo` does not call Apps Script)
