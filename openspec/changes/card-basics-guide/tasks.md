## 1. Full-screen viewer

- [x] 1.1 Module `web/viewer.js`: a second `<dialog>` in the top layer, hires with fallback to small, closing by tap/✕/Escape/swipe down, native zoom
- [x] 1.2 Tapping the image in the card dialog opens the viewer; the card dialog stays open after closing

## 2. "Basics" section

- [x] 2.1 Check catalog `rarity` values (pokemontcg.io `/v2/rarities`), pick real examples, check image responses (200)
- [x] 2.2 Module `web/guide.js`: data and rendering — holo, reverse, promo, rarities (symbol, how to spot it, `rarity` value, example)
- [x] 2.3 "Basics" button in the header; an example opens the card dialog from the catalog or the image viewer
- [x] 2.4 "?" links next to the rarity and the variant picker in the card dialog lead to the "Basics" entry
- [x] 2.5 Offline: modules in the `web/sw.js` precache, cache version bumped; images via the image cache

## 3. Verification

- [x] 3.1 Module syntax check (`node --check`) and loading via `make pwa-serve`
- [ ] 3.2 Visual check on Android (Pixel) and iPhone: viewer over the card dialog, zoom, swipe, "Basics" offline

      3.1: node --check of all modules; headless Chrome (600px wide) on a copy of web/ with a test card:
      "Basics" → example → card dialog over "Basics" → image → viewer → ✕ (card dialog stayed) → "?" next to
      the rarity → Double Rare entry; without the card in the catalog the example opens the viewer; no console errors.
      All 24 example images (small and _hires) answer 200. 3.2 not checked: no device and no browser access.
