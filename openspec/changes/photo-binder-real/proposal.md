## Why

The first measurement on real binder photos from the web (20 openly licensed photos of binder pages, 244 cards, kept
locally and never committed; the owner's measurement folder) showed four failures that the synthetic set does not have:
card backs in pockets were shown as cards (20 of 34 backs), whole rows of two-page spreads were not found (detector 74%
vs 91% on synthetic pages), a frame over two cards foreshortened by a close-up matched nothing, and basic energies
matched an energy of another type. On 2026-12-12 the owner approved all four fixes with the condition that no metric
regresses on the synthetic set, the owner's real photos or the phone timing.

## What Changes

- **Card backs** (`web/backs.json`, `tools/build_backs.py`, `withBacks`/`backDistance` in `web/phash.js`). The official
  English back (also printed on Japanese cards since 2001) is a reference: its artwork dHash and the mean colors of the
  descriptor grid, for 0° and 180°. A detection that is not clearly a card and whose frames are close to a back (combined
  distance ≤ 90) is dropped before matching. `--extra NAME=IMAGE` adds another back from a local scan (the 1996–2001
  Japanese back has no clean source yet).
- **Two-page spreads** (`web/detect.js`). Grid completion splits the page at the widest gap between card columns and
  completes each page on its own (`splitPages`). A second selection pass adds card-sized frames from places that the
  best-600 candidate pool left empty (on a busy spread ~20k candidates crowd out whole rows); a second-pass frame is
  kept only if it matches a card within 72.
- **Frames over two cards** (`splitQuad`/`splitFrame` in `web/phash.js`). On a photo with several frames, a frame that
  stays uncertain after matching (> 66) is replaced by its two halves if one half matches a card within 56, 12 closer
  than the whole frame, and the other within 72.
- **Basic energies** (`web/energy.json`, `tools/build_energy.py`, `withEnergy`/`energyRefine`). For every basic energy
  of the index: its type and a 3×4 color grid. When the nearest card is a basic energy, energies are re-ranked by dHash
  plus color; a reprint with the same colors keeps the dHash order (margin 6).
- Matching speed so that the extra cards do not cost phone time: the side adjustment of uncertain frames scores against
  the 256 nearest cards instead of the whole index, the JS combined distance skips cards early (the same result), and a
  fallback frame of a very different size stays only if it matches a card within 60.
- `tools/recog_bench.py` and `tools/browser_bench.py` load the new optional files; service worker `v110` caches them.

## Non-goals

- The 1996–2001 Japanese back (needs a clean reference image from the owner: `tools/build_backs.py --extra`).
- Telling Base Set from Base Set 2 / Legendary Collection prints with the same artwork on a whole-page photo.
- Paid APIs, neural networks, npm dependencies. Indexes, IndexedDB, the protocol and the spreadsheet do not change;
  without `backs.json`/`energy.json` recognition works as before.

## Impact

- Code: `web/detect.js`, `web/phash.js`, `web/embed.js` (`cellsFeatures` split out of `cellFeatures`, same output),
  `web/sw.js`, new `web/backs.json` (9 KB, derived numbers only) and `web/energy.json` (33 KB), new
  `tools/build_backs.py`, `tools/build_energy.py`, `tools/test_binder_recog.py`, a spread check in `tools/test_detect.py`.
- Web binder photos (20 photos, 244 cards; aggregated numbers only): detector 74.2% → 89.3%, right artwork 66.0% →
  79.6%, false frames 21 → 1 (the old Japanese back), shown precision 76.7% → 85.4%, confident precision 99.0% → 99.2%.
- Synthetic test set: every type ≥ before; all synthetic top-1 94.6% → 94.8%; binder found 91.1% → 92.6%, correct
  87.2% → 88.2%, false 2 → 1, pages without errors 48% → 56%; the owner's real photos 8/10 → 8/10.
