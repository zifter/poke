# Proposal

## Why

The owner chose the public launch address — `poke.zifter.dev` (2026-12-10). The old `cards.zifter.dev` must keep working:
it has installed PWAs, guests' local collections (IndexedDB is tied to the origin), issued `/shared` links
and sign-in sessions.

## What Changes

- The Worker serves both addresses (`routes` with `custom_domain`); Cloudflare creates DNS and the certificate on deploy.
- Google sign-in works on each address with its own redirect URI: the new `GOOGLE_REDIRECT_URIS` list
  extends the existing `GOOGLE_REDIRECT_URI` and `GOOGLE_ADDITIONAL_REDIRECT_URI`. Sessions (`__Host-` cookies) are per address.
- New "Share" links, previews (`og:image`, `og:url`) and the `canonical` of the "About" page point to `poke.zifter.dev`.
  Old `cards.zifter.dev/shared` links open as before.
- No forced redirect: it would cut guests off from their local collection.

## Capabilities

### Modified Capabilities

- `custom-domain` — a second app address and the canonical address of links.

## Impact

`wrangler.jsonc`, `worker/google-auth.js`, `web/sync-url.js`, `web/sharing.js`, `web/about.html`, `web/shared.html`,
`web/og.jpg` (`tools/make_og.py`), SW v77, README. Tests `tools/test_drive_oauth.py`, `tools/test_sharing_ui.py`.
The owner adds the redirect URI to the Google OAuth client.

## Compatibility

IndexedDB, the protocol and sheets do not change. Each address has its own local data; the cloud collection is determined
by the Google account and is the same on both.
