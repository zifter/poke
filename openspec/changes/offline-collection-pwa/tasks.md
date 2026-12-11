# Tasks

## 1. Backend in the spreadsheet (Apps Script)

- [x] 1.1 New sheet format: `Cards` with `uid`/`updated_at`/`synced_at`, `Catalog` with prices, `Prices`; migration of old rows
- [x] 1.2 Background catalog import from the pokemontcg.io dump on GitHub, in chunks, every 7 days
- [x] 1.3 Price refresh every 30 days per set with retries and a snapshot in `Prices`
- [x] 1.4 `doPost` API with a token: `push`, `pull`, `history`, `status`; `onEdit` for manual edits
- [x] 1.5 Manifest: "anyone" access + token, trigger permissions; remove the old HtmlService interface
- [x] 1.6 Deploy, run "Set up spreadsheet", wait for the catalog import, check `pull` with the token
      (2026-11-22: deploy @5; pull via curl — ok, 20,776 unique cards, 177 sets, 1025 species.
      All card_ids checked against the GitHub dump: nothing missing or extra. The parallel-run race is fixed,
      duplicates merged with the backup Catalog_backup_1795343770819. Catalog pending=0; prices pending=63.)

## 2. PWA: core and sync

- [x] 2.1 IndexedDB: catalog, collection, settings; collection and binder operations
- [x] 2.2 Offline search: "CODE NUMBER", species, name; matching lines and recognized cards to the catalog
- [x] 2.3 Sync: push/pull, last-write-wins, auto-start on launch, when the network appears, after an edit
- [x] 2.4 Service worker: offline shell and card image cache; manifest and icon for iPhone

## 3. PWA: screens

- [x] 3.1 Collection: value, living dex by generation, sets in progress, card list with sorting
- [x] 3.2 Scan: code and number input, list input, review screen
- [x] 3.3 Photo without a queue: online only, recognize immediately, show the review; offline — a hint
- [x] 3.4 Card: prices, history, adding, "−1", binder
- [x] 3.5 Pokédex and sets with progress and missing lists
- [x] 3.6 Settings: URL, token, Gemini key and model, status, reset

## 4. Release and verification

- [x] 4.1 Publish the PWA: Cloudflare Workers, <https://pokedex.pokemon-collection.workers.dev> (Pages is deprecated in wrangler 4)
- [ ] 4.2 Check on iPhone: install to the Home Screen, first sync, airplane mode — search `PBL 12` and add, network back — the edit is in the spreadsheet
      (2026-12-02: the owner postponed the iPhone check to a separate run after the release.)
- [ ] 4.3 Check a binder page photo with a Gemini key; if numbers are recognized poorly — change the model
- [x] 4.4 Update the README and `make` targets (PWA deploy)

## 5. Settings across devices

- [x] 5.1 Settings sheet and protected read/write APIs for the encrypted document
- [x] 5.2 Encryption in the browser, key migration, offline edits and loading on a new device
- [x] 5.3 Checks of encryption, conflicts, a wrong token; publishing and checking spreadsheet access
- [ ] 5.4 Compact design per avoid-ai-design: search, lists, settings, contrast and focus; interface check
      (Code and publishing are done, avoid-ai-design scan: 0 findings. The visual check was not done: the browser denied access to the PWA and localhost.)

## 6. Promo cards and input on Android

- [x] 6.1 Fix parsing of promo numbers and hyphenated codes; check against the catalog
- [x] 6.2 Keep the editable query and focus during sync; remove auto-opening of the result and the pull loop
- [x] 6.3 Center the sync SVG and check the mobile scenario, including rotation
      (Pixel7 Android 14, Chrome via an authorized ADB: rotation around the center; CRI 12 → CRI 1 during a pull with a 15 s delay, focus and keyboard kept; full erase without a dialog. An isolated setup without writing to the spreadsheet.)
- [ ] 6.4 Check recognition on two real photos of the owner's promo cards

- [x] 6.5 Simplify the dialog: variant buttons instead of a select, remove condition, amount and note; check choosing and adding holo on Android

- [x] 6.6 Keep the color of all cards in sets; show ownership with a border and a caption under the image. The full-color Pitch Black catalog checked on Pixel7.

## 7. Price recollection

- [x] 7.1 Fix lost errors in the price queue, check retries and empty responses; publish and rerun the collection

      Deploy @7, runPrices and status checked: pending=171, failed=10, noPrices=me6/me55c/me5/me4. Collection continues with the hourly trigger; price completeness is not claimed.

- [x] 7.2 Wire up TCGdex fallback prices, keep the provenance, check matching and load collection prices

      Deploy @8: pull confirmed prices for 30/30 collection cards, 14,857/20,776 of the catalog, 1075 of them from TCGdex. Braixen me4-12: CM 0.03 EUR / reverse 0.10 EUR, TCG 0.18 USD. The rest of the queue continues.

- [x] 7.3 Load prices of all 2024–2026 sets first, check per-set coverage and mark gaps explicitly

      Deploy @10; 20 sets of 2024–2026 processed. Coverage 3451/3485, 18 sets complete. 4 Delta Reign cards have no pricing in TCGdex, the 30 Classic Collection cards do not map to a separate source set. Repeated errors stay in the queue.

## 8. Recognition resilience

- [x] 8.1 Add bounded retries and fallback Gemini models, statuses, a timeout, stopping on key/balance errors; check with tests without sending photos

## 9. Promo catalog and card dialog

- [x] 9.1 Add all English physical TCGdex promo sets, keep them when Sets updates; check MEP 079, completeness against the source and sync

- [x] 9.2 Reserve space for the image, add a set link, compact prices and a single-line variant picker; check on Android

- [ ] 9.3 Exclude shared Cardmarket products for different numbers; recheck fresh sets and the Zinnia 140 estimate

- [x] 9.4 Add set sorting by price and a separate value caption, remove ownership captions under tiles

      9.1: 20,953 unique cards; all numbers of the 12 physical TCGdex promo sets are present, W Promotional is empty in the source. 9.2: Android Pixel7/Chrome via ADB — Blastoise, Holo, Pokémon GO link. 9.3: Zinnia fixed; the general recheck of fresh sets continues, do not close the task yet.

## 10. Activity log

- [x] 10.1 Saving local changes and events in one transaction, grouping batches
- [x] 10.2 Activity sheet, resending without duplicates, loading by cursor, syncs and background events
- [x] 10.3 A separate tab, filters, card links, offline and send status
- [x] 10.4 Checks of a lost response, conflicts, local atomicity; publishing, API and Android checks

## 11. Album app

- [x] 11.1 Rework shared styles, navigation and the summary; add set covers, keep compact actions
- [x] 11.2 Check Android, search, sorting and the card dialog; publish the design
- [x] 11.3 Update the app icon: red background, white mark, safe Android crop
- [x] 11.4 Replace card thumbnails with set logos, check the fallback code and the offline cache, publish

## 12. Local photo recognition

- [ ] 12.1 Replace cloud recognition with local processing on the phone. Find cards in the photo, match them against the local catalog and show results for confirmation. Process the photo immediately in memory. Done when, after the needed data is loaded and with the network off, a single card and a binder page of up to nine cards, including promo cards, are recognized. The whole process works without network requests and without a Gemini key.
