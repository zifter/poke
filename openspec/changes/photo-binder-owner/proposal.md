## Why

The owner photographed their own binder pages (57 photos, 476 pockets) of modern Scarlet & Violet and Mega Evolution cards in 9-pocket
sleeves (kept locally, never committed or published) and asked for three things: a card placed face down must be recognized as a card
back and shown as such, never matched to a random card and never silently dropped; the printed placeholder inserts they
keep in empty pockets and the empty pockets themselves must never be reported as cards; glare should be handled where it
is cheap. The first run on current main (SW v110) found:

- 43 of 110 placeholder inserts (a white sheet with the Pokemon's number, a line drawing and its name) shown as a card
  with a weak match (64–87); empty pockets with sleeve glare shown as a card.
- 20 of the 57 photos were shot with the phone turned, so the cards lie sideways in the photo (the photos carry no
  orientation tag). The detector looks for upright cards only: it framed halves of cards and every answer on these photos
  was wrong (0 of 86 cards, most of the 68 false frames).
- Card backs (38): since PR #50 a detected back is dropped before matching, so the user does not learn that a pocket holds
  a card at all; 26 were silently dropped and 12 shown as a random card (glare moved the detector frame off the back).
- Glare: 8 of 15 cards under strong glare or a crumpled sleeve were wrong.

## What Changes

- **Card backs are shown as backs** (`matchDetections` in `web/phash.js`). A detection that matches the back references
  (`BACK`, unchanged thresholds) is no longer dropped: it is returned in reading order with `kind: 'back'` and no card
  candidates (`NO_MATCH`), unless a card frame already covers the place. A weakly matched final frame (> 64) within the
  back threshold of a back reference is a back too (glare or a crumpled sleeve moved the detector frame off the back). The review screen shows a row "card back — flip
  the card over to scan it" (`localItem(..., kind)` in `web/core.js`, new i18n key `match.photoBack` in every language);
  the row has no card, cannot be added, and a Gemini answer for the same pocket does not replace it (Gemini cannot see the
  card's face either). Training labels get an optional `back` flag per row.
- **Printed inserts and colorless empty sleeves are not cards** (`plainness`/`notACard`, `INSERT` in `web/phash.js`). For
  a weak match only (best distance ≥ 60), the frame is sampled on a 24×34 grid: an insert has a white artwork window
  (≥ 54% of the window close to the brightest part of the frame) and little saturated color (≤ 14% of the frame); an
  empty sleeve has no saturated color at all (≤ 1%, best distance ≥ 70). Such frames are dropped. A good match is never
  dropped.
- **Sideways shots** (new `web/page-scan.js`, `scanPage`). The detector + matching steps move into one function used by
  the main thread (`web/recog.js`), the Web Worker (`web/recog-worker.js`) and both benchmarks. When no frame of the
  upright pass matches a card within 55, the photo is parsed once more turned by 90° and matched in both card
  orientations (90° and 270°: the same detections with the corners shifted by two; choosing the orientation on a few
  frames or by dHash alone failed on pages where inserts or stadiums come first); the pass with more good matches wins and its frames are mapped back to the original photo (corners in card order). Upright photos with any good match
  are parsed exactly as before.
- `tools/recog_bench.py` and `tools/browser_bench.py` run `scanPage` when it exists (older commits for `--compare` run
  the three steps); service worker `v114` caches `page-scan.js`.

## Non-goals

- Glare-specific processing: no cheap fix was found that does not move other sets; glare cards are reported as still
  failing (7 of 15 on the owner's set).
- Recognizing which card is behind a back, the 1996–2001 Japanese back, detecting backs that the detector does not frame.
- Paid APIs, neural networks, npm dependencies. Indexes, IndexedDB, the sync protocol and the spreadsheet do not change.

## Impact

- Code: `web/phash.js`, new `web/page-scan.js`, `web/recog.js`, `web/recog-worker.js`, `web/core.js`, `web/app.js`,
  `web/index.html` (a calm style for the back row, no new color), `web/training.js`, `web/i18n/*.js`, `web/sw.js`;
  `tools/recog_bench.py`, `tools/browser_bench.py`; tests in `tools/test_binder_recog.py` (synthetic insert, card,
  sleeve; a sideways page of catalog cards) and `tools/test_detect.py` (the back row).
- Measured numbers (aggregates only) are in `tools/recog_bench/README.md`.
