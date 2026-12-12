# Poke Collection — offline Pokémon TCG collection tracker

**English** · [Русский](README.ru.md)

[![CI](https://github.com/zifter/poke/actions/workflows/ci.yml/badge.svg)](https://github.com/zifter/poke/actions/workflows/ci.yml)

Poke Collection (Poke for short) is a progressive web app for collectors of English Pokémon TCG cards. It keeps the whole
catalog (~21,000 cards with market prices) on your phone, so in a shop with bad reception you can type
`MEW 199` and immediately see the price and whether you already own the card. It also tracks
set progress and a living dex of all 1025 species, and can recognise cards on a photo of a binder page right on
the device.

Live app: <https://poke.zifter.dev> (the former <https://cards.zifter.dev> redirects there; guests get a one-tap transfer of their collection) — free, no sign-up (guest mode keeps your collection in the browser).

| Collection | Sets |
|---|---|
| <img src="docs/screenshots/collection.png" width="240" alt="Collection screen"> | <img src="docs/screenshots/sets.png" width="240" alt="Sets list"> |

> **Unofficial fan project.** Pokémon, card names and card images are © Nintendo, Creatures, GAME FREAK
> and The Pokémon Company. This project is not affiliated with, sponsored or endorsed by them. Card images are
> loaded from public card databases for reference only and are not part of this repository's license.

## Features

- **Offline first** — catalog, prices and your collection live in IndexedDB. Search by `SET NUMBER`
  (`PBL 12`, `SVP 001`, `PR-SW`), Pokédex number or name, and add or remove cards without a network.
- **Sync** — optional Google sign-in stores the collection in a spreadsheet in *your own* Google Drive
  (`drive.file` scope). Last-write-wins per row; offline edits are pushed when the network returns.
- **Photo recognition on the phone** — a pure-JS detector finds cards on a photo, perceptual hashes and a
  small colour descriptor match them against the catalog. Photos are processed in memory only. If you add
  your own Gemini API key, Gemini runs in parallel and its answer is merged with the local result.
- **Prices** — collected from pokemontcg.io and TCGdex (Cardmarket EUR and TCGplayer USD) every 30 days, with
  our own price history snapshots.
- **Binders** — Pokédex, set and free binders with a 3D page view (three.js), wishlist, incoming orders,
  sharing a read-only collection link (also as a QR code drawn on the device) and receiving trade requests on it.
- **Offline sharing** — show your cards to a nearby phone as an animated QR code (no network on either phone); the
  receiver sees a read-only preview and can save it as a friend's collection. Scan has a "Friend's QR" mode for it, and the
  card camera offers to switch there when it sees such a code.
- **Master sets** — every finish of a card from TCGdex (Poké Ball, Master Ball, Cosmos, stamps…) with its own price, "base / master" progress per set.
- **CSV export** of the collection, wishlist and cards in transit, made on the device (works for guests and offline).
- UI in **English, German, French, Italian, Spanish, Polish, Greek, Brazilian Portuguese and Russian** (picked from the browser language, switchable in Settings); cards stay English.

## Architecture

```
Phone (PWA, IndexedDB, service worker)
  ├── /api/catalog ─────────▶ Cloudflare Worker ──▶ catalog spreadsheet (Apps Script, read-only)
  ├── /img/<host>/<path> ───▶ Cloudflare Worker ──▶ R2 image mirror (fills itself from card image hosts)
  ├── /api/drive/* ─────────▶ Cloudflare Worker ──▶ the user's own Google Sheet (OAuth, Durable Object per account)
  ├── photo ──▶ detect.js + phash.js on device (no network)
  └── photo ──▶ Gemini API with the user's key (optional, in parallel)

Apps Script (src/) — hourly jobs: catalog import (7 days), prices (30 days), legacy token sync API
```

| Path | What |
|---|---|
| `web/` | The PWA. Vanilla ES modules, **no build step and no npm dependencies**. Entry: `index.html`, `app.js`, `core.js`, `sw.js`. |
| `worker/` | Cloudflare Worker: image mirror, catalog proxy, Google Drive OAuth and sync, shared links. |
| `src/` | Google Apps Script backend: catalog and price jobs, legacy sync API. Deployed with clasp. |
| `tools/` | Python helpers and tests (`tools/test_*.py`), index builders for photo recognition. |
| `openspec/` | Requirements and design decisions ([OpenSpec](https://github.com/Fission-AI/OpenSpec)). |

## Run locally

Requirements: Python 3.9+, Node.js 24 (tests only; `node:sqlite` is used), Google Chrome (browser tests).

```sh
make pwa-serve            # static PWA on http://localhost:8765
```

The static server serves `web/` only; the Worker routes (`/api/catalog`, `/img/…`, `/api/drive/…`) are not
available, so the guest catalog does not load. To run the full stack locally with the Worker:

```sh
cp .dev.vars.example .dev.vars   # fill in your own values; never commit .dev.vars
make dev                         # Worker + static assets on http://localhost:8787 (pinned Wrangler)
```

`wrangler.jsonc` points at the maintainer's R2 buckets, Durable Object and Apps Script deployment. For your own
deployment create your own buckets and change the names, `SYNC_URL` and the route.

## Tests

```sh
make hooks                # once per clone: pre-commit git hooks (gitleaks, lint); required, see CONTRIBUTING.md
make test                 # every tools/test_*.py: Node.js unit tests and headless Chrome UI tests
```

Set `CHROME=/path/to/chrome` if Chrome is not in the default macOS location. Photo-recognition tests need
`python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt`; tests that need a local image
cache print `SKIP`. `tools/test_upgrade.py` checks upgrades from every previous IndexedDB version and needs the
full git history. CI runs the same `make test` on every push and pull request, plus a `pre-commit` job with the git hook checks.

## Data sources

- Catalog: [PokemonTCG/pokemon-tcg-data](https://github.com/PokemonTCG/pokemon-tcg-data) and [TCGdex](https://tcgdex.dev) (promo sets).
- Prices: [pokemontcg.io](https://pokemontcg.io) and TCGdex (Cardmarket and TCGplayer data).
- Species list: [PokeAPI](https://pokeapi.co). Booster pack images for the photo index: [tcgcsv.com](https://tcgcsv.com).
- `web/phash.json`, `web/embed.json`, `web/strip.json` and `web/booster-index.json` are derived numeric indexes
  (hashes and projections) computed from card and pack images; they contain no images.
- `web/vendor/three.module.min.js` — [three.js](https://threejs.org), MIT.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md), not in public issues.

## License

The source code is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only).
If you run a modified version as a network service, you must offer its source code to its users.

The license covers this project's code only. Pokémon names, card images and trademarks belong to their owners
(see the disclaimer above); third-party code keeps its own license (three.js — MIT, jsQR — Apache-2.0).
