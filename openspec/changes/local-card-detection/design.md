## Context

`photo-card-matching` taught the app to match a card against the catalog by the perceptual hash of the artwork
window (`web/phash.json`, 20,753 cards), but the card frame came only from Gemini. We need to find
cards in the photo ourselves, fast (target — under ~1 s on a phone) and offline, and use Gemini
as a parallel boost.

## Goals / Non-Goals

**Goals:** a local result immediately and offline; no worse than before when online; merging without losing
manual edits; no libraries and no photo storage.

**Non-Goals:** sideways cards, OCR, neural networks, recognizing the variant from the photo, backend and index changes.

## Decisions

- **Hough on edges, not contours.** Cards on a binder page touch each other across a narrow gap,
  and closed contours merge. The tops and bottoms of cards in one row lie on one line, so Hough
  lines confirm weak edges through neighbors. Edges use the maximum gradient over R, G, B: a yellow
  border on a light sheet barely differs in brightness. Voting happens only along the gradient
  direction; ρ cells are smoothed, otherwise a slanted line splits its votes in half.
- **Prefix sums of support.** For each line, support is computed once, separately for the two
  polarities, so the support of any segment between corners is O(1). This allows enumerating all pairs
  of line pairs (hundreds of thousands of quadrilaterals) in tens of milliseconds.
- **Selection.** Aspect ratio 63:88 ±13%. 2×2 and 3×3 blocks are rejected by corner cells: inside there are cards
  about 1/N of the block size with two adjacent shared sides. Card halves (top down to the bottom of the
  artwork) are rejected because they share three sides with a larger frame. Mixed side polarity
  is penalized: this rejects a "card + gap + edge of the neighbor" frame, while a light sleeve edge
  does not forbid the frame. Vertical orientation only: "sideways cards" inside a real one
  produced more false frames than benefit.
- **The final frame is chosen by the catalog.** Each found card has up to 8 fallback frames
  and two variants completed by aspect ratio from the top and bottom edge. The chosen frame is the one whose
  artwork window is closest to some index card. Uncertain frames (over 48 bits)
  are adjusted by shifting sides by ±3.5–7%. When frames conflict, the best one gets the place, and the loser
  takes its next one.
- **Hash through a homography.** Each pixel of the 136×128 window is taken from the brightness pyramid level
  where the window is about its native size; the whole card is not rectified. The hash is the same dHash-256 as the index.
- **Merging by IoU.** Gemini rows and local rows are matched greedily by IoU ≥ 0.3. A pair is the Gemini
  text + `combineVisual` over the union of two `nearest` results (minimum distance). User
  edits are marked in the row (`edited`) and carried over by `keepEdits`.

## Risks / Trade-offs

- Checked on synthetic images built from catalog pictures, not on the owner's real photos (lighting, textured
  sleeves, strong perspective may be worse). Thresholds are to be tuned on real photos.
- Catalog-based adjustment pulls the frame toward any close card; so it is enabled only for
  uncertain matches, and automatic checking requires a margin over a card with a different name.
- `phash.json` (1.1 MB) is now part of the offline shell: the first install of the update is heavier.

## Measurements

`python3 tools/test_detect.py --bench 100` (100 synthetic 1200×1600 photos: 75 3×3 pages with 8%
empty pockets, 25 single cards; rotation ±6° (single cards ±15°), perspective up to 7%, sleeves, film,
glare, blur, noise, JPEG 55–85): 97.2% of cards found; locally top1 87.9%, top5 92.2%;
confident 81.3%, of which 529/530 correct. The previous path (Gemini-like frame ±3% without rectification):
top1 64.0%. Time in Node on a Mac: detector median 95 ms, hashes and search 124 ms per page.
Chrome, the whole screen from picking the file to the result: about 0.3 s per 3×3 page.
