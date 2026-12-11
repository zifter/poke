# Design

## Context

Now: a Google Sheet with a bound Apps Script; the interface is an HtmlService page `/exec`
("only me" access), cards are searched online in pokemontcg.io, the `Catalog` sheet is a search cache.
Apps Script cannot work offline (a service worker inside the HtmlService iframe does not work),
the run limit is 6 minutes, and pokemontcg.io often returns 500/502.

## Goals / Non-Goals

**Goals:**
- The spreadsheet is the single source of truth for the collection, catalog, prices and history.
- The phone works offline: search by code and number, price, ownership, adding, progress.
- Sync without manual export: by a button and when the network appears.
- Photo → cards online, with a review before adding.

**Non-Goals:**
- Offline photo recognition and a photo queue.
- A native app, multiple users, non-English cards in the catalog.

## Decisions

**PWA + Apps Script as the backend.** A PWA (vanilla JS, ES modules without a build, IndexedDB, service worker)
gives offline on iPhone without the App Store. Apps Script bound to the spreadsheet is the sync API
(`doPost`) and background jobs. Alternatives: the Sheets API directly from the PWA via OAuth (needs our own
OAuth client in GCP and a Google login in the PWA — more complex and fragile on iOS); a native app
(Apple Developer $99/year, TestFlight) — overkill for one user.

**Backend access — "anyone" + a secret token.** A web app with "only me" access requires
a Google cookie and does not accept requests from another domain. So access is anonymous, and each request
carries a token from Script Properties (shown in the spreadsheet menu). Requests are `POST` with
`Content-Type: text/plain` to avoid the CORS preflight that Apps Script does not answer.

**The catalog comes from the pokemontcg.io dump on GitHub, not from the API.** The dump (`sets/en.json`,
`cards/en/<set>.json`) is stable and complete (177 sets, 20,671 cards as of 2026-11-22, including Delta Reign).
Import is a background job in chunks of ~4.5 minutes; every 7 days, only new cards.
Fresh sets have images on `images.scrydex.com`, old ones on `images.pokemontcg.io`; we store the link as is.

**Prices — the pokemontcg.io API per set, every 30 days.** The request `q=set.id:X&select=id,cardmarket,tcgplayer`,
up to 250 cards per page; failed sets are retried up to 4 times in later runs. The price block
in `Catalog` is written with one `setValues` per run, and a snapshot is appended to `Prices`.
Source prices can be stale (for some cards Cardmarket was updated months earlier), so
we store `prices_at` with the source dates and show it.

**Sync: last-write-wins per row.** A `Cards` row has `uid`, `updated_at` (edit time,
set by the device or by `onEdit` in the spreadsheet) and `synced_at` (server write time). Push: upsert by `uid`,
the larger `updated_at` wins. Pull: rows with `synced_at > since`, where `since` = the server time
of the previous sync minus 5 minutes (overlap for a write/read race). The catalog — by the catalog row's
`updated_at`. Deletion is `qty = 0`; sheet formulas count by `qty`.

**Recognition — Gemini from the browser.** CORS on `generativelanguage.googleapis.com` allows requests
from any origin (checked 2026-11-22). The default model is `gemini-3.5-flash-lite` (the largest
free daily limit), `mediaResolution: HIGH`, JSON by schema; on a 400 for a schema field —
a retry without the schema. The photo is downscaled to 1600 px and not stored. The plain key is stored in the device's IndexedDB; an encrypted copy of the settings is in the Settings sheet.

**PWA hosting — Cloudflare Pages** (the account and the `zifter.dev` domain already exist). The static files are public,
but they contain no data: everything personal comes from the spreadsheet by token.

## Risks / Trade-offs

- Setup, manual run and the hourly trigger use a shared `ScriptLock` before writing data and queues.
  Running setup again repairs the catalog after earlier races: it copies the source sheet to
  `Catalog_backup_<timestamp>`, merges by `card_id` preferring fresh non-empty values,
  and updates `updated_at` so the fixed rows sync.

- [pokemontcg.io returns 5xx] → the catalog comes from GitHub; prices are retried per set; the app does not depend on the API at runtime.
- [The dump or API stop updating] → new sets will not appear; fixed by switching the source in Apps Script, the sheet format does not change.
- [First catalog download ~3–4 MB of JSON] → once and online; after that only changes.
- [iOS may clear PWA storage] → `navigator.storage.persist()`; the data is in the spreadsheet anyway, another sync restores the copy.
- [The Gemini free limit is not officially published] → the model is changed in settings; if it runs out — a paid key (~$0.001–0.002 per photo).
- [The token in the PWA on the phone] → a leak gives access only to the collection; the token is changed in Script Properties.
- [Apps Script trigger quota: 90 minutes per day] → the hourly trigger works only while there is a job; a full import or prices take several runs once a week or month.

## Shared Gemini settings

One encrypted Settings document holds the Gemini key and model. Web Crypto: AES-256-GCM,
random salt (16 bytes) and IV (12 bytes), HKDF-SHA-256 from the token with a separate context.
This protects the copy in the spreadsheet, not against someone holding the token or managing the Apps Script.
The settings API reads the document; saveSettings under ScriptLock accepts the later edit
(updatedAt + a random id for equal times). Only ciphertext is sent to the spreadsheet.
The local pending is stored as one IndexedDB object; a successful response clears pending only
if the user did not save a new edit during the request. A network error keeps pending.
The first connection reads the shared settings first; an old local key migrates only
if there is no shared document yet. Clearing the key is an explicit save of an empty key with a new timestamp.
The API URL and token are not synced. Changing the token requires saving the key again.

## Compact catalog interface

The owner chose dense lists and search with minimal decoration. The contract is DESIGN.md.
The collection summary is compact; search is available immediately, living dex details expand.
Shared recognition settings are separate from the device connection. Contrast, focus and
reduced motion are checked together with keeping existing features.

## Promo card search and screen refresh

The set code is parsed by the longest known prefix from Sets, including PR-SV/PR-SW.
Printed promo prefixes map to promo set identifiers; the numeric part is compared
without leading zeros only within the chosen set. A full number can determine the promo set if
recognition did not return a known code. For promo sets the series size is not shown as a denominator.
The editable search query is saved on every input. The end of a sync does not
replace the active input field. The dialog opens on tapping a result, not on render.
After a pull, a new sync is scheduled only when there are dirty rows.
The sync icon is a 22px SVG inside a fixed 44px button; rotation around the center
of the viewBox is applied to the SVG, not to the whole button. Reduced motion turns rotation off.

The add dialog was simplified at the owner's request: a native radio group shown as four buttons (2×2 grid), without condition, purchase and note fields. Old data stays in the spreadsheet; new records use the previous default condition NM.

The sets catalog keeps the full color of all artwork. Ownership is shown by a green border and a text status under the number, without overlays on the image.

Price errors move to the end of the queue only after the run finishes, with no cutoff by attempt count. The status keeps failed (per-set counters) and noPrices (a successful response without prices). The runPrices API is protected by the existing token and ScriptLock, continues the active queue or starts a new one, and limits processing to a 20-second budget between batches. The hourly trigger continues the queue.

By the owner's decision, TCGdex was added as a fallback Cardmarket/TCGplayer provider.
Catalog gets price_source/price_url, Prices gets source; columns are added on the right.
A separate fallback queue per set with a cursor inside a set and priority for collection sets.
Fresh fallback prices are not overwritten by the older primary source. Currency and
set/number/name checks prevent mixing data; Cardmarket holo is used as reverse
only when variants.reverse exists. The direct CardTrader API requires a personal API token.

The fallback queue prioritizes the current and two previous years (now 2024–2026), including cards with prices from the primary provider. Fresh TCGdex rows are not requested again. runFallback with prioritizeRecent moves recent sets up in the active queue, keeping old sets and the cursor.

Recognition: gemini-retry.js runs the main model at most twice with a 2 s pause, then one request each to gemini-3.8-flash and gemini-3.1-flash-lite. HTTP 429/404 switch the model immediately, 401/402/403 stop the chain. A 20 s timeout per request; network errors are retried only while the device is online. A single retry without schema/mediaResolution is allowed only on a 400 compatibility error. The photo is not written to storage.

MEP is missing from the main dump: a separate weekly promos queue imports the missing cards from TCGdex under ScriptLock. The ID mep-079 keeps leading zeros. The main Sets import keeps the extra set; search supports MEP079 and MEP 079. Images without a source URL are not made up.

The promo catalog covers 12 physical English TCGdex promo sets, without Pocket. hgssp maps to hsp; numbers are normalized for matching without changing existing IDs. The queue stores sets and a cursor to stay under the Script Properties limit. The empty W Promotional remains an explicit source limitation.
The card dialog keeps the existing palette and typography: a 63:88 image, a set link, a price/reverse table, date details on expand and four radio buttons in one row.

For repeated card names within a set, Cardmarket idProduct values are compared across different numbers. A shared product or a failed check excludes CM; TCG is kept, and the card dialog explains the exclusion. Already saved fresh prices are rechecked with a separate job flag; old Prices snapshots stay as history of the received data. Set sorting compares the final EUR estimate and puts missing prices at the end; the value is moved out of the truncated number line.

Log: IndexedDB v2, the activity store. Cards and events are saved in one transaction. A record has ID, group_id, occurred_at, device_id, category, action, details; Activity adds received_at. Large batches are split into records of 30 changes and shown as one group. The server accepts only allowed fields and stores JSON details; a write is idempotent by ID under ScriptLock. The read cursor is the number of received rows of the append-only sheet. The result of a successful sync is recorded and sent at its end without starting a new sync; an error stays local until the next attempt. Local actions describe intent; a conflict of a row rejected by the server is reflected separately in the sync result. Raw errors/keys/photos are not logged.

The album-v1 look is defined by DESIGN.md: inline SVG icons, consistent typography and grid, a red summary with real data, set thumbnails from the catalog. No new dependencies/fonts. The compact dialog and business logic are kept.

Set covers were replaced with logos from images.logo of the source dump; tools/build_set_art.py generates the web/set-art.js artwork catalog. These are interface assets, not an alternative collection store. The existing image cache keeps downloads. On an img error the image is removed, revealing the fallback code. The 72×54px area size is fixed.
