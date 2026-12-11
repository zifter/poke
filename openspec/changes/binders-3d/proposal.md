## Why

The owner sorts cards into physical 360-card binders: the Pokédex fills four
binders, each generation starting on a new page. The black one covers Gen 7–9, the white one is
reserved for energies and Trainer cards. The goal is to see the binders in the app: create
specific binders (name, color), set which binder a card is in, and flip through them like real ones.

## What Changes

- `Binders` sheet in the spreadsheet: name, color, layout rule, page count; push/pull sync
  with last-write-wins and deletion by flag, like the wishlist.
- Layout rules: "Pokédex #A–#B" (slot by species number, "generation starts a new page" flag;
  the cards are those marked "in binder"), "Set" (slot by card number, missing ones shown faded)
  and "Free" (pocket number or order of addition).
- `binder_id`, `binder_slot` columns appended to the end of the `Cards` sheet: a card sits in one place.
- "Binders" screen on the home page: list, one-button creation of your Pokédex binders, editor.
- Viewer: 3D binder on three.js (lives in `web/vendor`, works offline), animated page
  flipping, swipe, jump to species number, tapping a pocket opens the card; without WebGL —
  a flat spread.
- Card dialog: "binder, page, pocket" caption and binder picker.

## Non-goals

- Dragging cards between pockets in 3D.
- Automatic placement of duplicates and variants in the Pokédex binder (still one card per species).
- Photos of binder pages in 3D (images come from the catalog).

## Compatibility

- IndexedDB: version 4, new `binders` store; the upgrade from v1–v3 is checked by `tools/test_upgrade.py`.
- Protocol: `push.binders` and `pull.binders` are optional; without a `pushed.binders` response binder edits
  stay unsent. The old PWA does not send `binder_id`/`binder_slot` — the backend keeps the
  values in the sheet; an empty string from the new PWA is an explicit "remove from binder".
- Sheet: new `Binders` sheet; `Cards` columns are only appended, the header is appended automatically.
- Log: `binder_id`/`binder_slot` appear in the state only when set.
- Deploy: backend, then PWA.

## Capabilities

### New Capabilities

- `binders`: binders, layout rules, card slot and 3D viewer.
