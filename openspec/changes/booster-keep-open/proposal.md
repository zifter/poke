# Proposal

## Why

On the "Purchases → Boosters" screen, the end of a sync (`refreshAfterSync`) and any price edit recompute the result
and replace its markup. Expanded "Which species" and "How it was calculated" blocks close as a result: the user was browsing
cards of missing species, and the block collapsed on its own. The owner approved the fix before stage 2 of the public launch.

## What Changes

- Expanded result blocks are remembered in screen memory by the pair "booster, block kind" and expanded again after
  the recount; cards in "Which species" are drawn immediately, without an empty block flashing.
- A block the user collapsed stays collapsed; blocks of a deleted booster are forgotten.

## Capabilities

### Modified Capabilities

- `purchase-evaluation` — the booster comparison screen.

## Impact

`web/booster-compare.js`, `web/sw.js` (cache v85), test `tools/test_booster_ui.py`. The state is not saved
to IndexedDB or the sheet; the protocol, storage and backend do not change.

## Compatibility

Rendering only; the data and the `boosterCompare` format are unchanged.
