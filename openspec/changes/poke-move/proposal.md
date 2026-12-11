# Proposal

## Why

The owner decided: one name and one primary address. The full name is "Poke Collection", the short one is "Poke" (no accent, never
"Poké"), the primary
address is `https://poke.zifter.dev` (2026-12-11). Right now the interface, titles, manifest, `og:site_name` and landing pages
are called "Cards", and `cards.zifter.dev` serves the same site without a redirect — search engines see duplicates.
A blind 301 from `cards` is not possible: guest data (IndexedDB, localStorage) is tied to the origin, and a guest would lose the collection.

## What Changes

- The name "Cards" → the full "Poke Collection" in `<title>`, `og:site_name`, the manifest (`name`), JSON-LD, landing pages,
  the "About" page, Open Graph images and the README; the short "Poke" — `short_name`, the icon label
  (`apple-mobile-web-app-title`), the header on a narrow screen (the full name where it fits) and the texts of the 9 language dictionaries.
  The "unofficial fan project" disclaimer stays; the descriptive "Pokémon TCG" does not change.
- `cards.zifter.dev` → `poke.zifter.dev`:
  - A 301 with the same path and parameters (the browser keeps `#` by itself) — only for pages without user data:
    landing pages `/<code>/`, `/about.html`, `/privacy.html`, `/sitemap.xml`, `/robots.txt`, `/shared`. Done by the Worker
    (`legacyRedirect`); the paths are listed in `assets.run_worker_first` — free tier, everything in the repository;
  - the app (`/`) on the old address decides by itself: no data on the device — it goes straight to the new address with the same
    path, parameters and `#` (new visitors, `?ref`); data present — a "Move collection" banner;
  - moving: data is passed to a hidden iframe `poke.zifter.dev/move/` (the same site `zifter.dev`, the iframe has the same
    storage as a poke tab), it merges the data into its database (a newer row stays) and answers which rows it
    has. Only after all rows are confirmed does the old address set the `movedTo` mark and go to the new one; after that —
    immediately. Nothing is deleted on the old address;
  - Google sign-in: the collection is in Drive; before leaving, edits are sent (if not sent — we stay), only
    settings are moved, and on the new address the user signs in again. Apps Script token sign-in moves the rows and the token.
- `canonical`, `hreflang` and `sitemap` — only on `poke.zifter.dev` (on `cards` those pages answer 301).

## Capabilities

### Modified Capabilities

- `custom-domain` — one primary address, moving guest data from the old one.

## Impact

`web/move.js`, `web/move-receive.js`, `web/move/index.html`, `web/app.js`, `web/_headers` (frame-src, frame-ancestors
for `/move/`), `web/sw.js` (v95), `worker/index.js`, `wrangler.jsonc`, dictionaries, landing pages (`tools/build_landing.py`),
`tools/make_og.py`, README. Test `tools/test_move.py`.

## Compatibility

- Storage: no new stores or fields; the `movedTo` mark is a new `meta` record.
- An installed PWA on `cards`: the SW goes to the network first, so the server does not redirect `/` and the app files —
  otherwise the installed app would go to the new address without data.
- A guest's unsent edits are moved together with `dirty`; with Google sign-in, leaving waits for server confirmation.
