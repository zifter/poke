## Why

Previously only Gemini recognized photos: offline or without a key the button was unavailable, and image matching
(`photo-card-matching`) waited for `box_2d` frames from the model response. In a shop with poor network that is several
seconds of waiting or a complete failure. The owner asked on 2026-11-24: "finish local card detection;
if there is access, let the Google request go too, and we will combine the answers; the goal is the fastest possible
local operation".

## What Changes

- **Finding cards in the photo on the phone** (`web/detect.js`, plain JS, no libraries): color edges,
  the Hough transform, quadrilaterals with the 63:88 card aspect ratio, rejecting blocks of several cards
  and card halves, completing missing binder grid cells. A single card, a 3×3 page,
  sleeves and film.
- **Local image matching** (`web/phash.js`): the artwork window is taken through a homography
  with perspective rectification; among several frames of a card, the one closest to the
  `phash.json` index is chosen, and uncertain frames are adjusted by distance to the catalog. A confident card is checked,
  a doubtful one shows candidates and is not checked.
- **Review screen right away**: the local result appears offline. The Gemini request (with network and key)
  goes out at the same time; its answer is merged with the rows by frame IoU and updates them in place.
  Manual edits (check mark, chosen card, variant, quantity) are kept; cards found only by
  Gemini are appended.
- **Offline or without a key** only local parsing works; the photo button is no longer blocked.
- The owner requirement is reworded (AGENTS.md, `openspec/config.yaml`): the photo is processed
  immediately and only in memory, never stored or queued; local recognition
  works offline, Gemini only online. The ban on queues and photo storage stays.
- The service worker puts `detect.js` and `phash.json` into the offline shell (cache version `v26`).

## Non-goals

- Cards lying sideways in the photo (90°): only vertical cards are searched locally; Gemini finds those.
- On-device OCR of the set code and number and neural embeddings — still not done.
- Telling holo/reverse apart from the photo without Gemini: a local row gets the `normal` variant; the variant
  comes from the Gemini answer or is chosen manually.
- Storing photos or crops, a photo queue, deferred sending to Gemini when the network appears.
- Changes to the backend, sheets, sync protocol and the `phash.json` index.

## Compatibility

- **IndexedDB:** unchanged, same database version (3). Nothing is added.
- **Sync protocol and sheets:** unchanged; the backend is not touched.
- **`UI.review`** (in-memory state of the review screen): the row format is the same (`card`, `alts`, `variant`,
  `qty`, `checked`, `warn`, `needsCheck`, `match`, `error`, `line`). Only optional fields are added:
  `box`, `local`, `gemini`, `vis`, `edited` on rows and `status`/`local`/`pending`/`hidden` on the object.
  List input produces the same rows as before.
- **Service worker:** cache version `v25 → v26`; the old shell cache is deleted on activation, as before.
  `phash.json` (1.1 MB) is now downloaded on install so that local recognition works
  offline right after the update.
- `hashesForBox` in `phash.js` and the `generateWithFallback` signature did not change.

## Capabilities

### Modified Capabilities

- `photo-scan`: photos are available offline; Gemini is a boost, not a requirement.
- `photo-match`: local card finding, local image matching, merging with the Gemini answer.

## Impact

`web/detect.js` (new), `web/phash.js`, `web/core.js` (`localItem`, `geminiItem`, `mergeReview`,
`keepEdits`, `matchBoxes`, `joinVisual`), `web/app.js` (`rPhoto`, `drawReview`), `web/sw.js`,
`tools/test_detect.py` (new), AGENTS.md, README.md, `openspec/config.yaml`.
