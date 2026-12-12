## Why

Recognition is tuned on the owner's real binder photos, but their labels live in hand-edited JSON on one Mac
(`tools/recog_bench/binders.json`, a hand `labels.json`), and binder pages now need more than card ids: card backs,
placeholders (printed non-card inserts), empty pockets, unreadable and partial cards, glare/angle/sleeve flags.
Labeling 60+ pages by editing coordinates is slow and error-prone. The owner wants a private labeling studio: photos
in a bucket, the app pre-labels them with its own pipeline, the owner reviews and corrects, the benchmark reads the result.

## What Changes

- A private R2 bucket `poke-labels` (binding `LABELS`), separate from user and production data, never public, never in git.
- `worker/labels.js` — `/api/labels/*`, owner only: the Google account signed in on this browser (the existing Drive
  session cookie) whose id is in the `LABELS_OWNERS` secret, or `Authorization: Bearer LABELS_TOKEN` for the CLI.
  Everyone else gets 401 on every path; without the binding — 404. No public listing.
- Upload strips metadata on the server (EXIF/XMP/IPTC, comments, MPF side images; only the orientation stays) —
  the EXIF location never reaches the bucket. The photo id is a hash of the stripped bytes (re-uploads dedupe).
- Labels: JSON per photo in the benchmark's box format, a superset of the hand `labels.json` (pocket classes
  card/back/placeholder/empty/unreadable/partial, flags glare/angle/sleeve/jp, the phone's top-5 with distance d).
  Saves need `If-Match` (no lost updates); every save is also written to `history/` — nothing is overwritten in place.
- `web/studio.html` (`/studio`, noindex, not linked, not in the offline shell): upload by drag and drop or file picker
  (phone too), a queue filtered by status (new / pre-labeled / reviewed) and issue, pre-labeling with `recog.js`
  (detect.js + phash.js, WASM SIMD in a Web Worker) on the same 1600 px copy the app parses, review with frames on the
  photo, the crop next to the top 5 catalog candidates, classes, flags, catalog search, drawing/adjusting/deleting frames,
  keyboard shortcuts, versions. English and Russian strings (a private tool, its own dictionary `web/studio-i18n.js`).
- `tools/labels.py push <folder>` / `pull` / `list` — the Mac CLI; push imports a hand `labels.json`
  (or `binders.json`) into photos whose label is still empty.
- `tools/recog_bench.py --source studio` (reviewed photos only) or `--source <folder>` (a hand `labels.json`) —
  pages table plus a per-class table: cards found/correct, and how often backs, placeholders and empty pockets
  are shown as a card.

## Non-goals

- Changing recognition (detect.js, phash.js) — another change works on placeholders and backs.
- Labeling inside the app, sharing labels with anyone but the owner, paid services.

## Compatibility

- IndexedDB, the sync protocol, the spreadsheets and the app screens do not change; the studio is a separate page.
- `binders.json` and the default bench run are unchanged; `--source` is new and optional.
- Deploy: create the bucket and the secrets first (the Worker config references `poke-labels`), then `make pwa`;
  the SW cache version is bumped. Without `LABELS_OWNERS`/`LABELS_TOKEN` the API answers 401 to everyone.
