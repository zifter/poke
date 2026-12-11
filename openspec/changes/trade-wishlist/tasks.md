## 1. Backend

- [x] 1.1 Apps Script: `submitTrade` without a token, checking against the selection, the `TradeRequests` sheet, `trades`/`tradeStatus`/`tradeDelete` operations.
- [x] 1.2 Worker and the Drive Durable Object: `/api/shared/<account>/<id>/trade`, `/api/shared/resolve/trade`, the `trades` table, the same operations.

## 2. Interface

- [x] 2.1 View page: selection mode, draft, list review, name/contact/comment, sending and errors.
- [x] 2.2 "Share" dialog: a "Trade requests" section, a new-requests badge on the button.

## 3. Verification

- [x] 3.1 `tools/test_trade_requests.py` (Apps Script in Node, both screens in Chrome), `tools/test_drive_oauth.py` (Durable Object).
- [ ] 3.2 After deploy: sending from a phone through the owner's real link and the request appearing in the spreadsheet.
