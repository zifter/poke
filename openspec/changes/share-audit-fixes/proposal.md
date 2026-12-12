# Proposal

## Why

The sharing audit of 2026-12-12 found the feature safe with caveats:

- Every random id sent to `/api/shared/legacy/<uuid>` cost an Apps Script call of about 5 s. That is cheap load on the
  Apps Script quotas that the catalog and legacy sync depend on. On top of that, a revoked old link was still served from
  the colo cache for up to 60 s.
- The share panel did not say what a recipient sees or that a link never expires. It also did not say that the link title
  is public.
- The old direct link form `#d/<account>/<id>` was still accepted. It put the account id in every link, so links from the
  same owner could be correlated. Its request path also carried the secret, which put it in logs. An account id of another
  namespace answered 503 instead of 404.
- The `image` value of a shared card was passed through from the sheet unchecked.

## What Changes

- Old Apps Script links:
  - Apps Script gets the action `shareIds`, guarded by the Worker secret, which returns the ids of live links.
  - The Worker keeps this list in the colo Cache API for 60 s and calls `readShare`/`submitTrade` only for an id on the list.
  - An unknown id refetches the list at most once every 5 s, so a link created a moment ago opens. Unknown ids are answered 404
    without caching.
  - An Apps Script that does not have `shareIds` yet keeps the old behaviour.
  - Revoking an old link makes Apps Script report it with `POST /api/shared/legacy-revoked` (CATALOG_PUSH_URL and the
    CATALOG_PUSH_TOKEN Bearer token). The Worker then writes `share-revoked/legacy/<id>` and evicts its cached copy.
  - Before a cached copy is served, the Worker checks the marker and the list.
- Share panel:
  - A note under the scope choice says that a recipient sees the cards and their quantities and can send a trade request.
    It also says that purchase prices, notes, the wishlist and the email stay hidden, that "Entire collection" includes
    cards added later, and that the link has no expiry until it is revoked.
  - A hint under the title says that the title is public.
  - Both strings are in all 9 languages.
- Direct links:
  - The PWA builds Drive links only as short codes and no longer puts the account id into the share source.
  - An old `#d/<account>/<id>` link still opens. The page sends the pair in the `x-share-link` header to `POST /api/shared/resolve`.
    The Worker makes sure the short-code route exists, unless the link was revoked, and the page then replaces its address
    with the short code. A saved trade draft moves to the new address.
  - The `/api/shared/<account>/<id>` path stays for installed PWAs from before this change.
  - An account id of another namespace is a 404.
  - A cached short-code response is served only when its route exists and the link has no revoke marker.
- Images: the DO, the Worker (old links) and Apps Script send `image` only when it is an https URL on a catalog image host,
  otherwise `''`.

## Non-goals

- Link expiry dates and a one-click "new link" button. Revoke and create does the same today, and the panel now says the
  link does not expire.
- Breaking old links: every link that worked before keeps working.

## Impact

- Deploy order: the Worker first, then Apps Script (`make push`, `make deploy`), then the PWA. Each order is safe: without the
  new Apps Script the Worker falls back to per-id reads, and without the new Worker the revoke report gets a 404 and is ignored.
- No storage, protocol or sheet changes. `image: ''` on a card is an existing field value.
