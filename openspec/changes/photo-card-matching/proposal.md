## Why

Task 4.3: photo recognition does not always find the right cards. Gemini returns the set code,
number and name, but matching with the catalog relied on the small number: with a misread
number, someone else's card was chosen without a warning; with a typo in the set code or name —
"card not found". The name, printed largest of all, was barely used, and the card image
was not used at all.

## What Changes

- Fuzzy comparison of the name (diacritics, ♀/♂, punctuation, typos, ex/V/VMAX suffixes,
  the "Team Rocket's" owner prefix) and the set code (one letter: PBI → PBL).
- The name is always checked against the card found by code and number. On a mismatch the card is searched
  by name in the same set, then by number and set size, then by name only. Doubtful
  results are not checked automatically and show the reason.
- A perceptual hash (256-bit dHash) of the artwork window: Gemini additionally returns the frame
  of each card (`box_2d`), and the app crops the card from the photo in memory and compares it with the
  `web/phash.json` index (built by `tools/build_phash.py` from the same open sources as the catalog).
  The image confirms the text, fixes a wrong number or finds the card when the text did not help.
- The result's thumbnail and name open the regular card dialog, including the full-screen image viewer.

## Non-goals

- Neural embeddings (CLIP/MobileNet) and on-device OCR — the next step if the hash is not enough.
- Offline recognition: photos stay online-only and immediate, without queues or storage.
  (Revised by the `local-card-detection` change: local parsing works offline.)
- Telling holo/reverse apart by image: the variants share one image in the catalog.
- Backend and spreadsheet changes.

## Capabilities

### New Capabilities

- `photo-match`: matching a recognized card with the catalog by name, code, number and image.

## Impact

`web/core.js` (resolveItem, combineVisual, nameScore), `web/phash.js`, `web/net.js` (Gemini schema and
prompt), `web/app.js` and `web/index.html` (review screen), `web/sw.js`, `web/phash.json`,
`tools/build_phash.py`, `tools/test_phash.py`.
