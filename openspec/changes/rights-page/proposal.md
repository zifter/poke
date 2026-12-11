# Proposal

## Why

Before the first marketing posts the owner approved a "For rights holders" page (2026-12-11): a rights holder
should immediately see that this is an unofficial fan project, where card images come from and where to write to ask for removal.

## What Changes

- A static page `/<code>/rights/` in 9 languages (`tools/build_landing.py`, `rights.*` keys in the dictionaries):
  an unofficial fan project, no affiliation with Nintendo / The Pokémon Company / Creatures / GAME FREAK, the image
  and data sources from the code (pokemontcg.io, TCGdex, Scrydex, the TCGplayer CDN; Cardmarket and TCGplayer prices), how to ask to remove
  material and a promise to answer quickly. The address is `rights@zifter.dev`.
- Links: the landing page footer (they are also the "About" pages), app settings next to the privacy policy; the pages are in
  `sitemap.xml` with `hreflang`.
- `rights@zifter.dev` — a Cloudflare Email Routing rule forwarding to the owner's already verified address (the same
  as `ALERT_EMAIL_TO`; the address is not written to the repository).

## Capabilities

### New Capabilities

- `rights-page` — a page for rights holders and an address for requests.

## Impact

`tools/build_landing.py`, `web/<code>/rights/index.html`, dictionaries, `web/app.js`, `web/promo.css`, `web/sitemap.xml`,
SW v96, `tools/test_landing.py`. Email Routing setup of the `zifter.dev` zone (outside the repository).
