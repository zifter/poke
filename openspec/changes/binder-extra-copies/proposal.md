# Proposal

## Why

The owner's feedback on the "Where to put it?" sheet: after a photo scan of a second Basic Fighting Energy the sheet
offered only "Without binder". The sheet listed only the places that "fit": a Pokédex binder only for a card with a
species number in its range, and the white binder only while the card's theme entry was free. The owner wants to see
every binder there, and sometimes to tuck one more card into a Pokédex binder behind the card already in its pocket.

## What Changes

- The sheet lists every live binder, for one card and for a batch ("All into <binder>" for every binder, the per-card
  pickers too). The suggestion rules do not change: the suggested place is first and preselected, "Without binder"
  is first when nothing is suggested. The sheet already scrolls with the Cancel / Add bar sticky: no expand step.
- A Pokédex binder takes a card as an **extra copy** when its pocket is taken ("Slot taken — will be added as an
  extra copy"), and at the end of the binder when it has no pocket for the card (another species range, no species
  number: "No slot for this card — goes at the end"). Replacing the card in a taken pocket stays a separate option.
- The white binder takes a card of an already filled theme entry as an extra copy behind that entry.
- The binder viewer counts extra copies in the pocket's check badge (front + behind), the binder tile shows
  "+N extra copies", the card dialog shows "… · extra copy" in the card's place and offers "<Pokédex binder> · extra copy"
  in its binder picker.

## Capabilities

### Modified Capabilities

- `binders` — every binder in the sheet; extra copies in Pokédex and white binders.

## Impact

`web/binders.js` (layout, choices, batch targets, viewer badge), `web/core.js` (`placeRow` accepts any live binder),
`web/binder3d.js` (badge count), the nine `web/i18n/*.js` dictionaries, `web/sw.js` (v140).
Tests: `tools/test_binders.py`, `tools/test_binder_sheet.py`.

## Compatibility

No new IndexedDB stores or fields, no protocol, sheet or column changes: an extra copy is the existing
`Cards.binder_id` set to the Pokédex binder's uid with `in_binder` false (see design.md). Older app versions see the
row in that binder (`locate` finds the binder, CSV export marks it "in binder") and simply do not draw it in a pocket;
nothing is lost or duplicated, and a sync round trip keeps the value unchanged.
