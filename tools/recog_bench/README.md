# Photo recognition benchmark

`make bench` — the phone's local path (`web/detect.js` + `web/phash.js` in Node) on the test set, compared
with the `pocket-v1.json` summary (the baseline of current production). Details about the set are at the top of `tools/recog_bench.py`.

Summaries in this folder: `--save <name>` writes `<name>.json`, `--compare <name>` compares with it. `real.json` — labels
of the owner's single photos, `binders.json` — labels of real binder pages.

## Card backs and basic energies

Two optional indexes next to `phash.json` (both loaded by the benchmark, `--backs none` / `--energy none` to run without):
`web/backs.json` — card back references (`tools/build_backs.py`, rebuilt only when `embed.json` changes its grid;
`--extra NAME=IMAGE` adds a back from a straight, tightly cropped local scan, e.g. the 1996–2001 Japanese back), and
`web/energy.json` — the type and a color grid of every basic energy (`tools/build_energy.py`, part of `make phash`).
Checks: `tools/test_binder_recog.py`.

## Real binder photos (local sets, aggregates only)

Two local sets of real binder page photos are measured outside this folder and never committed: openly licensed photos
from the web (20 photos, 244 cards, mostly vintage two-page spreads) and the owner's own pages (modern cards in
9-pocket sleeves, printed placeholder inserts in some pockets, a third of the shots taken with the phone turned).
Only aggregate numbers go here.

| Owner's binder photos (57 photos, 476 pockets: 307 cards, 110 inserts, 21 empty, 38 backs; 20 shot sideways) | SW v110 | SW v114 |
|---|---|---|
| Correct top-1, of all cards (a guessed label counts any print with that name) | 164/307 (53%) | 237/307 (77%) |
| Correct top-1, cards with a certain id | 149/219 (68%) | 199/219 (91%) |
| Correct top-1, sideways shots | 0/86 | 74/86 |
| Inserts shown as a card | 43/110 | 4/110 |
| Empty pockets shown as a card | 2/21 | 2/21 |
| Card backs shown as a back / as a card / not reported | 0 / 12 / 26 | 30 / 7 / 1 |
| Other false frames (halves of sideways cards, frames over two pockets) | 68 | 2 |
| Chrome, Worker + WASM SIMD, p50 / p90 per photo | 179 / 249 ms | 206 / 574 ms |
| Chrome, `?recog=js`, p50 / p90 per photo | 235 / 343 ms | 278 / 826 ms |

The p90 grows because a sideways shot is parsed twice (upright, then turned in both card orientations). On the web set
nothing changes for cards (right artwork 79.6%, false frames 1), and 19 of its 25 framed card backs are now shown as backs
instead of being dropped. Synthetic set: every type as before (rotation found 97% → 99%), single photos p90 90 → 92 ms in
Node, binder pages the same. Still failing on the owner's set: 7 backs behind strong sleeve glare (and one back of another
design), 7 of 15 cards under strong glare or a crumpled sleeve, basic energies of the same layout.

## Binder pages

For photos with several cards a separate "pages" table is printed:

| column | meaning |
|---|---|
| found | the share of cards in the photo that the detector found (recall) |
| correct | the share of all cards in the photo with a correct answer (top-1) |
| shown prec. | correct among the frames the phone would show as a card |
| no errors | pages where all cards are correct and there are no false positives |
| false | frames shown as a card where there is no card, or a second frame on the same card |
| empty pkt | of the false ones — completed grid cells (an empty pocket) that matched a similar card |
| ms | detector + matching per page (Node, M-series; a phone is slower) |

Rows: `binder` — synthetic (25 3×3 pages, sometimes empty pockets), `binder-real` — the owner's photos.

## How to add your own binder page photos (5–10 shots)

1. Photograph a binder page with a phone the way you do for recognition: the whole page,
   without a strong tilt. Variety helps: glare on sleeves, evening light, a page with empty pockets.
2. Move the shots to a Mac into `~/.cache/pokemon-collection/recog-bench/binders/` (JPEG/PNG, any name;
   photos never get into git).
3. A label draft:
   ```sh
   tools/.venv/bin/python tools/recog_bench.py --draft-binders
   ```
   For each new photo `tools/recog_bench/binders.json` gets an entry with frames and the phone's answer
   and the `"check": true` mark — the benchmark skips such pages.
4. Check each entry in `binders.json`:
   - each card's `id` is a catalog card_id (as in the app: `sv3-12`, `me4-84`); fix wrong ones.
     `d` is the distance to the answer: above ~60 — check those first.
   - remove rows where there is no card (an empty pocket, the table edge);
   - add missed cards: `{"id": "...", "box": [ymin, xmin, ymax, xmax]}` — coordinates 0..1000 of the photo height
     and width, approximately is enough (a match counts from IoU 0.3);
   - `empty` — how many empty pockets (for reference);
   - remove `"check": true`.
5. `make bench` — the `binder-real` row in the pages table.

Another way is photos from the app: a shot parsed and added via "Add checked", with the
"Send photos…" setting on, goes to R2 together with labels. `tools/.venv/bin/python tools/pull_photos.py`,
then `--draft-binders`: photos with 4+ cards get into `binders.json` by their R2 key (`key`), labels come from
the app (if all cards were checked — right away without `check`). But "Add" adds the cards to the collection,
so for pages you already own the first way is more convenient.

## The labeling studio (the preferred way for binder pages)

`/studio` on the site (owner only, not linked from the app) keeps photos and labels in the private `poke-labels` bucket:
drop photos (a phone works too) — the studio strips metadata, pre-labels them with the app's own pipeline and shows each
frame's crop next to the phone's top 5. Set the pocket class (1 card, 2 back, 3 placeholder, 4 empty, 5 unreadable,
6 partial), flags (G glare, A angle, S sleeve, J Japanese print), Enter accepts the top guess, ←/→ frames, ↑/↓ photos,
N draws a frame, R marks the photo reviewed. Every save is a version. From the Mac:

```sh
export POKE_LABELS_TOKEN=…                         # the LABELS_TOKEN Worker secret
tools/.venv/bin/python tools/labels.py push ~/poke-bench/owner-binders/2026-12-12   # photos + its labels.json
tools/.venv/bin/python tools/labels.py pull         # reviewed labels → ~/.cache/pokemon-collection/recog-bench/studio
tools/.venv/bin/python tools/recog_bench.py --source studio
```

`--source studio` runs only on reviewed photos (EXIF orientation applied, downscaled to 1600 px like the app) and adds a
per-class table: for cards — framed, shown, correct, top-5; for backs, placeholders and empty pockets — how often the
phone would show them as a card (false positives, also counted on the page). `--source <folder>` runs the same on a folder
with a hand `labels.json` ({ file: { sideways, note, pockets: [{ kind, id, box, glare, jp }] } }).
Locally without Cloudflare: `tools/serve_studio_test.py --data <folder>` (a fake bucket in a folder).

**How Poke saw it** (D in the studio) traces the same local parse on the device, step by step: layers over the photo
(working copy, Sobel edges, Hough lines, every candidate quad colored by its fate, the sideways pass, final and dropped
frames) and, for the selected pocket, the rectified card, the hashed artwork window and its 256-bit hash, the offsets
tried, the top candidates (dHash, combined, final distance, margin), the back / insert / empty-pocket checks against their
thresholds, energy and number-strip tie-breaks, and the decision in plain words. It uses the pipeline's own functions
(`web/recog-debug.js`; `detect.js`, `phash.js` and `page-scan.js` fill a trace only when one is passed).
T / Shift+T turn the view (a sideways shot opens turned so its cards are upright; boxes stay in photo coordinates),
C compares the pocket full screen with a catalog candidate.

**Owner notes.** Each photo and each pocket has a free-text note — hints for whoever works on recognition ("the sleeve
edge looks like the card edge", "a Japanese print"). `labels.py pull` writes them to `notes.json`; the bench report shows
a pocket's note next to its wrong answer and lists every note at the end. Read them before tuning on a photo.

## Time in the browser

`make browser-bench` (`tools/browser_bench.py`) — the same code in headless Chrome: the "Photo" screen step by step
(`photoPixels → scanPage`: `photoSource → detectCards → matchDetections`, and the turned pass for sideways shots) on this benchmark's synthetic set.
Prints per photo type the medians of decoding, the detector and matching, p50/p90 per photo and time per card, and separately — index
loading. `THROTTLE=1,4,6` — CPU throttling via the Chrome DevTools Protocol: a rough model of a slower phone,
not a measurement on a phone. Options: `--types`, `--per`, `--json`, `--photos <a folder with manifest.json>`.
Photos come from the set's cache (`~/.cache/pokemon-collection/recog-bench`); nothing is saved or sent.
A check of the setup itself without card images — `tools/test_browser_bench.py`.

More options: `--device mobile` — phone emulation (Pixel 7 screen, touch, Android UA; CPU speed — `--throttle`),
`--flags js|simd|worker` — the speedup mode (by default, as in the app, WASM SIMD for index search and parsing
in a Web Worker; in the app, for debugging — `?recog=js`, back — `?recog=default`), `--compare origin/main` — the same run for `web/`
from a commit and the before/after difference (and whether the answers match), `--stages` — time per stage via the CDP profiler,
`--camera` — also downscaling a 4032×3024 camera shot (`shrink`). The `stall` column is the longest main thread heartbeat
gap during a parse (how long the interface did not respond).
