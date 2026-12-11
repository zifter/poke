## 1. Fixes

- [x] 1.1 C1: mirror pull URL patterns (`canFill`), TCGplayer only from the bucket; checked on catalog URLs
- [x] 1.2 C3: limits by unprocessed requests and 50 per link in the Worker and Apps Script, a document lock in `submitTrade_`
- [x] 1.3 C4: `#s/<foreign deployment>` is not requested, "link not found"
- [x] 1.4 Service worker `v84`

## 2. Verification

- [x] 2.1 Tests: `test_mirror.py`, `test_trade_requests.py`, `test_drive_oauth.py`; `make test`
- [ ] 2.2 After deploy: `/img/` outside the pattern — 404, catalog images load; `/shared#s/<foreign>` — "not found"; Android
