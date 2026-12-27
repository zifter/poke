<div align="center">

<img src="brand/icon-256.png" width="96" height="96" alt="Poke Collection icon">

# Poke Collection

**Scan, price and track your trading card collection, fully offline, right on your phone.**

[![Open the app](https://img.shields.io/badge/open%20the%20app-poke.zifter.dev-b3261e)](https://poke.zifter.dev)
[![CI](https://github.com/zifter/poke/actions/workflows/ci.yml/badge.svg)](https://github.com/zifter/poke/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

**[Open Poke Collection →](https://poke.zifter.dev)** · free, no sign-up, no ads

**English** · [Русский](README.ru.md)

</div>

## Why

Collector apps often scan one card at a time, lock basic features behind a subscription and stop working when
the hall Wi-Fi at a big event gives up. Poke Collection keeps the whole English Pokémon TCG catalog
(about 21,000 cards with market prices) on your device. At a counter with no reception you type `MEW 199`, or photograph
a binder page, and instantly see the price and whether you already own the card.

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/media/scan-offline.webp" width="240" alt="Scanning a binder page in airplane mode: nine cards found on the phone, added with prices"><br><sub><b>Scan a binder page offline</b></sub></td>
    <td align="center" width="33%"><img src="docs/media/binders.webp" width="240" alt="Dex binders: a 3D binder with owned cards in pockets and empty pockets for missing species"><br><sub><b>Binders and Dex progress</b></sub></td>
    <td align="center" width="33%"><img src="docs/media/qr-share.webp" width="320" alt="Two phones in airplane mode: one shows an animated QR code, the other receives the whole collection"><br><sub><b>Share a collection by QR, no network</b></sub></td>
  </tr>
</table>

## Features

- **Works offline.** The catalog, prices and your collection live on the device. Search by set code and number
  (`PBL 12`, `SVP 001`), dex number or name, and add or remove cards with no network.
- **On-device photo scan.** Photograph one card or a 3×3 binder page; the phone finds the cards and matches them
  against the catalog by artwork, without a server. Optionally add your own Gemini API key: with a network it runs
  in parallel and its answer is merged with the local one.
- **Prices.** Cardmarket (EUR) and TCGplayer (USD) prices, refreshed every few days, with a three-month price chart for every card and for the value of the whole collection.
- **Binders.** Dex, set and free-form binders with a 3D page-turning view.
- **Dex.** A living dex of all 1025 species, with progress per generation. Each species has a value, the median price of all
  its cards, and the Dex can be ordered from the most or the least valuable.
- **Sets and master sets.** Progress per set, plus every special finish (Poké Ball, Master Ball, stamps…) with its own price.
- **Recently added.** How many cards the last purchase brought, new ones apart from extra copies, with the history of earlier additions.
- **Wishlist** with prices.
- **Orders on the way.** While you enter cards, the app shows which of them, or other cards of the same species, are already on
  the way, and a separately bought card never closes an order.
- **Phone-to-phone sharing.** Show your whole collection to a nearby phone as an animated QR code: no network on
  either phone. The receiver gets a read-only preview and can keep it as a friend's collection. Online, you can
  also share a read-only link.
- **Optional Google sync.** Sign in with Google to keep your collection in a spreadsheet in *your own* Google Drive
  and on several devices. Offline edits are sent when the network returns.
- **No account needed.** Guest mode keeps everything in the browser; sign in later if you want sync.
- **Installable** on Android, iPhone and desktop as a web app: no app store.
- **CSV import** from Collectr, TCGplayer, TCG Collector, PriceCharting, Dragon Shield, Sorted and our own export; for any other
  CSV you choose the columns. A preview before anything is added, unclear rows are never guessed, a repeated file does not
  double the collection, and an import can be undone. The file stays on the device.
- **CSV export** of the collection and wishlist, made on the device.
- **9 interface languages:** English, German, French, Italian, Spanish, Polish, Greek, Brazilian Portuguese and Russian.
  Cards stay English.

## Getting started

1. Open **<https://poke.zifter.dev>**. The first visit downloads the catalog (needs internet once).
2. Install it:
   - **iPhone / iPad (Safari):** Share → *Add to Home Screen*.
   - **Android (Chrome):** ⋮ → *Install app* or *Add to Home screen*.
   - **Desktop (Chrome, Edge):** the install icon in the address bar, or just use it in a tab.
3. Add cards by search or with **Scan**. Optionally connect Google Drive in Settings to sync.

## Privacy and your data

- **Your collection stays yours.** As a guest it lives only in your browser. With Google sync it goes to a
  spreadsheet in your own Drive; the app asks only for the `drive.file` scope (files it created).
- **Photos are never stored.** Scans are processed in memory and dropped. A photo leaves the device only if you
  add your own Gemini key (sent to Google for recognition) or turn on *Send photos to improve recognition*,
  which is **off by default**.
- **Light, cookie-free telemetry:** anonymous error codes and a few product events, no collection contents.
  Nothing is sent when your browser has Global Privacy Control or Do Not Track on.

Details: the [privacy policy](https://poke.zifter.dev/privacy.html).

---

## For developers

<details open>
<summary><b>Contents</b></summary>

[Architecture](#architecture) · [Tech stack](#tech-stack) · [Run locally](#run-locally) · [Tests](#tests) ·
[Photo recognition](#photo-recognition) · [Deploy](#deploy) · [Repository layout](#repository-layout)

</details>

### Architecture

```
Phone (PWA, IndexedDB, service worker)
  ├── /api/catalog ─────────▶ Cloudflare Worker ──▶ catalog snapshot in R2 (built by Apps Script)
  ├── /api/price-history/<set> ▶ Cloudflare Worker ──▶ three months of prices per set in R2 (built by Apps Script)
  ├── /img/<host>/<path> ───▶ Cloudflare Worker ──▶ R2 image mirror (fills itself from card image hosts)
  ├── /api/drive/* ─────────▶ Cloudflare Worker ──▶ the user's own Google Sheet (OAuth, Durable Object per account)
  ├── photo ──▶ detect.js + phash.js + embed.js + numstrip.js on device, in a Web Worker (no network)
  └── photo ──▶ Gemini API with the user's key (optional, in parallel)

Apps Script (src/) — hourly trigger: catalog import (every 7 days), prices and price history (every 3 days), legacy token sync API
```

Requirements and design decisions live in [`openspec/`](openspec/) ([OpenSpec](https://github.com/Fission-AI/OpenSpec)).

### Tech stack

- **PWA:** vanilla ES modules, **no build step, no frameworks, no npm dependencies**; IndexedDB, a service worker,
  a strict CSP (`web/_headers`). Vendored: [three.js](https://threejs.org) (3D binder), [jsQR](https://github.com/cozmo/jsQR)
  (QR fallback where `BarcodeDetector` is missing).
- **Backend:** a Cloudflare Worker with R2 and Durable Objects (`worker/`), Google Apps Script for the catalog and price jobs (`src/`).
- **Tooling and tests:** Python (`tools/`), Node.js 24 and headless Chrome.

### Run locally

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

### Tests

```sh
make hooks                # once per clone: pre-commit git hooks (gitleaks, lint); required, see CONTRIBUTING.md
make test                 # every tools/test_*.py: Node.js unit tests and headless Chrome UI tests
make lint                 # every pre-commit check over the repository, as CI does
```

Set `CHROME=/path/to/chrome` if Chrome is not in the default macOS location. Photo-recognition tests need
`python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt`; tests that need a local image
cache print `SKIP`. `tools/test_upgrade.py` checks upgrades from every previous IndexedDB version and needs the
full git history. CI runs the same `make test` on every push and pull request, plus a `pre-commit` job with the git hook checks.

### Photo recognition

All on the device, in a Web Worker, on photos held only in memory:

1. `detect.js` finds card outlines (a single card or a 3×3 binder page) with an edge detector, no libraries.
2. `phash.js` compares a perceptual hash of the artwork with `web/phash.json`.
3. `embed.js` adds a small colour descriptor (an LDA projection, `web/embed.json`).
4. `numstrip.js` tells reprints with the same artwork apart by the bottom number strip (`web/strip.json`).

The indexes are numeric hashes and projections built from catalog images; they contain no images.

```sh
make phash                # rebuild the indexes (image cache in ~/.cache/pokemon-collection)
make bench                # accuracy benchmark against the baseline (tools/recog_bench.py)
make browser-bench        # time per photo in headless Chrome (THROTTLE=1,4,6 for CPU throttling)
```

A daily [Index freshness](.github/workflows/index-freshness.yml) job fails when a catalog card with an image is missing
from `web/phash.json`: rebuild with `make phash`, bump the cache version in `web/sw.js` and deploy the PWA.

### Deploy

Backend first, then the PWA; every release bumps the cache version in `web/sw.js`. Updates must stay backward
compatible with installed apps and existing data (see [CONTRIBUTING.md](CONTRIBUTING.md#ground-rules)).

```sh
make push && make deploy  # Apps Script (clasp)
make pwa                  # Cloudflare Worker and web/ (wrangler)
```

Setting up your own installation (R2 buckets, Worker secrets, Apps Script) is described in [AGENTS.md](AGENTS.md#deploy-for-your-own-installation);
rollback and data restore in [docs/RUNBOOK.md](docs/RUNBOOK.md).

### Repository layout

| Path | What |
|---|---|
| `web/` | The PWA. Entry: `index.html`, `app.js` (screens), `core.js` (IndexedDB, search), `net.js` (sync, Gemini), `sw.js`. |
| `worker/` | Cloudflare Worker: image mirror, catalog, Google Drive OAuth and sync, shared links. |
| `src/` | Google Apps Script: catalog and price jobs, legacy sync API. Deployed with clasp. |
| `tools/` | Python helpers and tests (`tools/test_*.py`), recognition index builders and benchmarks. |
| `openspec/` | Requirements and design decisions. |
| `docs/` | Runbook and README media (not served by the app). |
| `brand/`, `cloudflare/` | Social assets; Cloudflare settings outside `wrangler.jsonc`. |

## Contributing

Issues and pull requests are welcome; for larger changes please open an issue first. Read
[CONTRIBUTING.md](CONTRIBUTING.md) (ground rules, mandatory git hooks, tests) and the design notes in [DESIGN.md](DESIGN.md).
Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in public issues.

## License

The source code is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only).
If you run a modified version as a network service, you must offer its source code to its users.

The license covers this project's code only. Card names, images and trademarks belong to their owners (see below);
third-party code keeps its own license (three.js — MIT, jsQR — Apache-2.0).

## Data sources and acknowledgements

- Catalog: [PokemonTCG/pokemon-tcg-data](https://github.com/PokemonTCG/pokemon-tcg-data) and [TCGdex](https://tcgdex.dev) (promo sets, finishes; MIT).
- Prices: the open Cardmarket price guide and TCGplayer prices from [tcgcsv.com](https://tcgcsv.com), matched to cards through TCGdex; [pokemontcg.io](https://pokemontcg.io) for the few cards without a match.
- Species list: [PokeAPI](https://pokeapi.co) (BSD-3-Clause). Booster pack images for the pack index: [tcgcsv.com](https://tcgcsv.com).
- Card images are loaded from these public card databases for reference and mirrored for speed; they are not part of
  this repository or its license. Each source keeps its own terms.

## Disclaimer

Poke Collection is an unofficial fan project. Pokémon, card names and card images are © Nintendo, Creatures,
GAME FREAK and The Pokémon Company. This project is not affiliated with, sponsored or endorsed by them.
