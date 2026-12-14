# Proposal

## Why

The owner asked for two things. Adding a card should ask where it goes: today a scan silently puts cards into the
Pokédex or white binder ("auto") and the card dialog has a single "In binder" checkbox, so cards for a set binder or
a free binder have to be moved one by one afterwards. And whether a card is owned should be obvious wherever a card
is shown: a thin green border and an "Owned · 0" line are easy to miss, especially in the dark theme.

## What Changes

- A "Where to put it?" sheet when cards are added, from the card dialog ("I have it") and from a scan ("Add checked",
  photo and list). The suggested place is on top, highlighted and focused: a set binder of the card's set, otherwise
  the free Pokédex pocket of its species, otherwise a free white-binder entry, otherwise "Without binder". Then the
  other places that fit, then "Without binder". A tap on a place selects it (the suggestion is preselected); the
  "Add" button on the right of the bottom bar adds the card there, Cancel is on the left (owner feedback after the
  first release: a tap that added at once was too easy to hit by mistake).
- Several cards get one sheet: "As suggested" (preselected; each card to its own suggestion, with a breakdown per
  binder), "All into <set or free binder>", "All without binder" and "Choose for each card" (a picker per card, shown
  when that option is selected). The same bottom bar: Cancel, then "Add N cards".
- No sheet when the user has no binders (adding stays one tap; the "In binder" checkbox of a living dex stays) or when
  every card being added already sits in a binder (a further copy joins that row).
- Owned marks: a check badge with the count on owned cards in search results, scan results, the set view (also the
  master set), the Pokédex lists, the binder viewer (flat and 3D) and an "✓ Owned · N" pill in the card dialog;
  missing cards are quieter (dimmed image, "Missing"). Light and dark themes; a new token `--on-ok`.

## Capabilities

### New Capabilities

- `owned-marks` — how owned cards are marked across the interface.

### Modified Capabilities

- `binders` — choosing a binder when a card is added.

## Impact

`web/binders.js` (suggestion, plan, sheet), `web/core.js` (`addCards` takes a chosen `target`), `web/app.js` (both add
paths, owned marks), `web/binder3d.js` (marks on the canvas pages), `web/index.html` (styles), `web/theme.css`
(`--on-ok`), the nine `web/i18n/*.js` dictionaries, `web/sw.js` (cache v138; v139 for select-then-Add). Tests: `tools/test_binders.py`,
`tools/test_binder_sheet.py` (new), `tools/test_promo.py`.

## Compatibility

No new IndexedDB stores or fields, no protocol or sheet changes: the sheet writes the existing `in_binder`,
`binder_id` and `binder_slot`. `addCards` keeps the old `binder` flag (used without binders); `target` is optional.
Nothing about the sheet is stored; offline it works the same.
