## Why

The owner shares a card selection with acquaintances to trade. Right now the recipient can only look: to ask for cards, they retype the names into a messenger. The owner wants the recipient to mark the cards themselves and send a ready "trade wishlist".

## What Changes

- The link view page gets a selection mode: tapping a card marks it, and a counter of selected cards is at the bottom.
- A wishlist is built from the selection: a card can be removed, a quantity set (if there are several copies), plus name, contact and comment.
- "Send to owner" saves the request at the owner's without the recipient signing in or registering.
- In the owner's "Share" dialog — a "Trade requests" section: sender, contact, comment, cards with images and an approximate value; "Copy list", "Done" / "Back to new", "Delete". The "Share" button shows the number of new requests.

## Capabilities

### New Capabilities

- `trade-wishlist` — a trade wishlist from a link recipient and the owner's incoming requests.

### Modified Capabilities

## Impact

The `shared.html` page (new module `web/trade.js`), the "Share" dialog (`web/sharing.js`), Apps Script (`submitTrade`, `trades`/`tradeStatus`/`tradeDelete` operations in `shares`), the Worker (`/api/shared/…/trade`) and the Drive account's Durable Object (the `trades` table).

## Compatibility

IndexedDB and push/pull do not change. The `TradeRequests` sheet is created on the first request; existing sheets and columns are not touched. The new PWA with an old backend hides the requests section (the operation is not supported), and the send button on the view page reports an error. Deploy: first the backend (Apps Script, Worker), then the PWA; service worker cache `v72`.

## Non-goals

Email/Telegram notifications (the project has none; Apps Script would need a new `script.send_mail` scope and re-authorization), the owner's in-app reply to the recipient, automatically removing cards after a trade.
