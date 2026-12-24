# Design

## Default: a separate card

`addCards` changes in-transit rows only when an item asks for it: `receive: true` (any order of this card, the same variant first,
older first) or `incomingUid` (exactly that row, no more copies than it still has). A caller that forgets the flag leaves a row open,
which is visible and easy to fix; closing a row by mistake is silent. Cards, wishlist, orders and the log are one transaction.

## Asking without slowing entry down

- **Card dialog:** two buttons replace the single one, so the answer is the same tap that adds the card. Nothing is remembered.
- **List and scanner:** one choice for the whole checked list, shown only if a card in it is on the way. "Separate card" is the
  default. A change is kept in memory until the app restarts and stays visible above the button; it is not stored, so a new session
  starts with the safe default. If orders arrive by sync after the list was drawn, the choice was not visible and the cards are
  added as separate.

A per-row choice was rejected: a pile being entered comes from one place, and mixed cards can go through the card dialog.

If the user did not choose a variant, "From the parcel" in the dialog adds the ordered variant.

## The same species

Rows are matched by the catalog `dex` numbers, so a card with two species matches both. Trainers and energy have no species, and
neither does a row whose card is not in the catalog. The index is built once per change of the orders or the catalog, because a
long list asks for every row.

## Two taps for a whole order

"All received" can add hundreds of cards, so leaving the screen forgets the first tap.
