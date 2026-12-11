## Context

Selection links are stored by the owner: the `CollectionShares` sheet (Apps Script) or the SQLite Durable Object of the Drive account. Public reading of a selection already works without sign-in: `readShare` in Apps Script and `/api/shared/…` in the Worker.

## Goals / Non-Goals

The recipient sends a request without signing in or registering — minimal friction: the owner sent the link personally, which is enough for trust. The owner sees the requests where they manage links.

## Decisions

- **No login for the recipient.** The only required field is the name; contact and comment are optional. The name and contact are remembered in the recipient's browser (localStorage) for next time, and the card selection as a draft keyed by the link. Everything works without localStorage.
- **Storage at the owner's, next to the links.** Apps Script — a new `TradeRequests` sheet (id, share_id, share_name, created_at, status, from_name, contact, comment, items_json, updated_at), rows in text format; text starting with `= + - @` is escaped with an apostrophe. Drive — a `trades` table in the SQLite Durable Object; the Drive user's personal Google spreadsheet does not change (the Worker has no separate sheet and needs no scope for it); on Drive disconnect the table is deleted together with the links.
- **The server checks the request against the selection.** An item is looked up by `card_id|variant` (for a card without a card_id — by name, set, number and variant) among the link's current cards; the quantity is at most what is available (rows of one card in different conditions add up). The request stores the server's snapshot of the card (name, set, number, variant, image), not the client's fields. A disabled link is `missing`.
- **Limits.** Up to 100 items, name ≤ 80, contact ≤ 200, comment ≤ 1000 characters, body ≤ 64 KB; at most 20 requests per hour per link and 1000 stored requests per owner.
- **Management** — the same protected `shares` operations (token or Drive session): `trades`, `tradeStatus` (`new`/`done`), `tradeDelete`.
- **New requests badge** — one call at most once every 10 minutes when the collection renders, and only when online with sync connected.
- **No notifications**: the project has no email/Telegram channel; see Non-goals in the proposal.

## Risks / Trade-offs

Anonymous sending is open to anyone with the link; spam is limited by the limits and by links not being public. Revoking a link stops new requests; received ones stay with the owner.
