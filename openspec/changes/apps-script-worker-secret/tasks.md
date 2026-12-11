## 1. Код

- [x] 1.1 `src/Code.js`: `workerKeyOk_`, `catalogSnapshot`, закрытый GET снимков, `readShare`/`submitTrade` с секретом, `null` в `doPost`, `literalRow_`
- [x] 1.2 `worker/index.js`: `/api/shared/legacy/…`, снимок POST с секретом и запасной GET, `/api/photo` (порядок проверок, `PHOTO_LIMIT`, отрицательный кэш, `SYNC_TOKEN_SHA256`)
- [x] 1.3 `web/shared.js`, `web/training.js`, SW v100
- [x] 1.4 Тесты: `test_legacy_share.py`, `test_trade_requests.py`, `test_catalog_push.py`, `test_mirror.py`, `test_training.py`, `test_wishlist.py`

## 2. После мержа (владелец)

- [ ] 2.1 `make pwa`, затем `make push` + `make deploy`
- [ ] 2.2 Убедиться, что Script Property `CATALOG_PUSH_TOKEN` совпадает с секретом Worker
- [ ] 2.3 По желанию: `printf %s "$SYNC_TOKEN" | shasum -a 256` → `wrangler secret put SYNC_TOKEN_SHA256` (тогда `/api/photo` не обращается к Apps Script)
