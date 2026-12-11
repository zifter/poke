## Why

After the color descriptor (`photo-embed-matching`, PWA v73) the main remaining error of local recognition is
reprints with the same artwork (sv1-195 / sv3-195, base4-39 / base6-23, trainer cards in different sets).
By image they are indistinguishable; they differ in number, set code and symbol, rarity, year — the bottom strip of the card.
The owner on 2026-12-08: the next step is recognizing the card number to tell reprints apart.

## What Changes

- **Number strip matching** (`web/numstrip.js`). If the image gives a tie (candidates within `VIS.near` = 8 of the best)
  and the candidates include reprints of the same artwork (catalog dHash ≤ 40), the bottom strip of the rectified card
  is compared with the strips of those candidates. A strip is the brightness of a 48×8 grid, normalized per strip, 4 bits per cell.
  Alignment is found by search: a coarse grid of shifts and scales, then refinement around the best ones.
  The leader changes only if another card's strip is closer by a set margin.
- Image distances per position do not change: the `VIS` thresholds and the "check it" mark stay, but the card
  with the matching number comes first.
- **Index** `web/strip.json` (~500 KB) — only the 1979 cards that have a similar artwork in the catalog.
  Built by `tools/build_strip.py`, part of `make phash`. The index is optional: without it recognition works as before.
- **Benchmark:** the `reprint` type — 100 photos of reprints from high-resolution images (the number reads more fairly
  than from the small index image). Set v4.
- The service worker puts `numstrip.js` and `strip.json` into the offline shell (cache `v74`).

## Non-goals

- Recognizing arbitrary text (OCR of letters and digits) without candidates. Matching solves "which of the reprints":
  the candidates are already known from the image. Gemini reads a card number outside the catalog.
- Paid APIs, neural networks, GPUs, npm dependencies.

## Impact

- Code: `web/numstrip.js` (new), `web/embed.js` (shared grid sampling `gridCells`), `web/phash.js`, `web/sw.js`,
  `tools/build_strip.py`, `tools/test_numstrip.py`, `tools/recog_bench.py`, `Makefile`.
- IndexedDB, the protocol and the spreadsheet do not change.
- Test (`tools/recog_bench/number-v1.json` vs `v73.json`): reprint top-1 67 → 77%, synthetic 92.4 → 93.6%,
  real photos 8/10 unchanged, +2 ms per card (Node).
