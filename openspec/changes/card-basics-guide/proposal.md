## Why

The owner is a beginner collector of English cards. In the card dialog they see the rarity
(`Double Rare`, `Illustration Rare`…) and the "Holo", "Reverse", "Promo" variants, but don't always
understand how they differ and how to spot them on the card itself. Also, the card image in the dialog
is small: to make out the artwork, number and rarity symbol, a full-screen image is needed.

## What Changes

- A "Basics" section (a button in the header next to settings): explains in Russian holo, reverse,
  promo and all rarities of English cards (old and modern) with symbols, signs
  on the card and examples of real cards with images. Works offline.
- An example in "Basics" opens the card dialog if the card is in the local catalog, otherwise
  a full-screen image.
- In the card dialog, a small "?" link next to the rarity and the variant picker leads to the matching "Basics" entry.
- Full-screen image viewer: tapping the image in the card dialog opens a large
  high-resolution image over the dialog; it closes on tap, the ✕ button, Escape or
  swipe down; the card dialog stays open. The same viewer is used for examples in "Basics".

## Non-goals

- A separate bottom navigation tab for "Basics" (navigation does not change).
- Animated holo/reverse shine imitation, own photos of cards.
- Japanese and other non-English rarity marks.
- A custom zoom gesture: the browser's native zoom is used.
- Backend, sheet and sync changes.

## Capabilities

### New Capabilities

- `card-basics`: the "Basics" section — variants and rarities explained with examples, links from the card dialog.
- `image-viewer`: full-screen card image viewer over the card dialog and in "Basics".

### Modified Capabilities

None.

## Impact

- `web/guide.js` (new): "Basics" data and rendering; `web/viewer.js` (new): full-screen viewer.
- `web/app.js`: import, header button, image tap and "?" links in the card dialog.
- `web/index.html`: "Basics" button in the header, a second viewer `<dialog>`, styles in a separate block.
- `web/sw.js`: new modules in precache, cache version bumped.
