## Why

The first version (a web app inside Apps Script) works only online and only as
an interface to the spreadsheet. The owner wants to use the tracker in a shop with poor internet:
enter the set code and number, see the price and whether the card is in the collection, and add it right away.
They also need the collection value and price history, and all the information — collection, card database,
prices — must live in their Google Sheet.

## What Changes

- The visual design of a digital album: an expressive summary, navigation with icons, set covers.

- A separate activity log: Activity in the spreadsheet, an offline copy, history of the collection/binder, syncs and background updates.

- **BREAKING**: the interface moves from Apps Script to a PWA on the phone; Apps Script stays
  the backend (sync API and background jobs). The old `/exec` web interface is removed.
- The spreadsheet gets the whole English card database (the `Catalog` sheet) with approximate prices,
  filled and refreshed by itself; prices — a snapshot every 30 days into the `Prices` sheet.
- The PWA keeps a copy of the catalog and collection, works offline, syncs with the spreadsheet
  by a button and when the network appears.
- Photo recognition via Gemini — online only, immediately, with a review screen before adding.
- Collection value and card price history.
- Shared Gemini settings across devices: an encrypted copy in the spreadsheet, connection by token.

## Non-goals

- Offline photo recognition and a "recognize later" photo queue.
- Japanese and other non-English cards in the catalog (manual adding only — later).
- External paid price history services; history starts with our snapshots.
- Multiple users, sharing, selling/trading through the app.
- A native iOS app and the App Store.

## Capabilities

### New Capabilities

- `card-catalog`: the whole card database and approximate prices in the spreadsheet, automatic updates, price snapshots every 30 days, card price history.
- `collection`: tracking my cards (variant, condition, quantity, binder) and the collection value.
- `offline-lookup`: finding a card by set code and number (and by species/name) offline, with the price and an "I have it" mark.
- `photo-scan`: recognizing cards from a photo when online and reviewing before adding.
- `sync`: the spreadsheet is the source of truth; syncing the phone copy by a button and when the network appears.
- `progress`: living dex progress by generation and by set, lists of missing cards.

### Modified Capabilities

<!-- There are no existing specs. -->

## Impact

- `src/Code.js`, `src/appsscript.json`: backend API (`doPost`), background jobs on an hourly trigger,
  web app access "anyone with the token" instead of "only me".
- New sheets: `Catalog` (new format), `Prices`; `Cards` gets the `uid`, `updated_at`, `synced_at` columns.
- A new `web/` folder (PWA) and hosting on Cloudflare Pages.
- External dependencies: the pokemontcg.io dump on GitHub (catalog), the pokemontcg.io API (prices), the Gemini API (photos).
