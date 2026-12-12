# Proposal

## Why

Finding L3 of the 2026-12-12 sharing audit: a share link lived until it was revoked, with no way to limit its lifetime.
Replacing a leaked link took two steps: revoke, then create a link with the same cards again.

## What Changes

- **Optional expiry**: never (the default), 7, 30 or 90 days, chosen when a link is created. The server enforces it.
  - Drive DO: the `shares` table gets two columns, `expires` (ms) and `days`. They are added in place and idempotently,
    so old rows get NULL and never expire.
  - An expired link answers 404 to viewers and trade requests, like a revoked one. It stays in the owner's list marked
    "Expired", so it can be reissued or revoked.
  - The DO sends `x-share-expires` with a link read. The Worker stores it with the edge-cached copy and never serves a
    copy past that moment.
  - Apps Script (old links) keeps expiry in a new `CollectionShareExpiry` sheet (`id`, `expires_at`, `days`). A separate
    sheet is needed because `CollectionShares` spreads a selection over a variable number of columns. An expired link is
    left out of `readShare`, `submitTrade` and the Worker's `shareIds` list.
  - `create` accepts `expiresDays` of 7, 30 or 90, or nothing. Anything else is `bad-request`.
- **Reissue**: `op: 'reissue'` creates a new link with the same name, cards and lifetime (counted from now) and revokes
  the old one in the same request.
  - The DO drops the row, snapshot and short-code route and writes the revoke marker.
  - Apps Script drops the row and its expiry and reports the revocation to the Worker.
  - The new row is written before the old one is removed.
- **UI**:
  - A "Link expires" select in the share panel.
  - The expiry date (or "Expired") on each listed link.
  - A Reissue button with a confirmation; the new link is offered right away.
  - The visibility note now says the link works until it is revoked or the chosen expiry ends.
  - Strings in all 9 languages.
  - The `list` response carries `expiry: true` and `reissue: true`. With an older backend the PWA keeps those controls
    hidden instead of sending fields that would be ignored.

## Non-goals

- Changing the lifetime of an existing link (reissue keeps it; a different lifetime means a new link).
- Notifying recipients about expiry.

## Impact

- Storage: one idempotent `ALTER TABLE ... ADD COLUMN` per DO, and one new sheet only when a legacy link gets an expiry.
  No existing sheet or column changes. Existing links never expire.
- Deploy: the Worker and PWA (`make pwa`), then Apps Script (`make push`, `make deploy`). Until Apps Script is updated,
  its `list` has no `expiry` flag, so a token-sync user simply does not see the new controls.
