## ADDED Requirements

### Requirement: A card back is not shown as a card

On a photo of binder pages the app SHALL recognize the back of a card in a pocket by comparing it with stored back
references (artwork hash and colors) and SHALL NOT show a catalog card for it. The check SHALL run on the phone offline.
A card whose match is clear SHALL never be treated as a back.

#### Scenario: Backs on a binder page

- **WHEN** a page has six cards and three pockets with the English card back facing up
- **THEN** the review screen has six rows and no row for the backs

#### Scenario: No references

- **WHEN** `backs.json` is missing or was built for another descriptor grid
- **THEN** recognition works as before

### Requirement: Both pages of a two-page spread are recognized

On a photo of two binder pages side by side the app SHALL complete missing grid cells for each page separately and
SHALL look for cards in places that the best candidate frames did not cover, so that a crowded page does not hide whole
rows of cards. A frame found this way SHALL be shown only if it matches a catalog card well.

#### Scenario: A spread with shifted pages

- **WHEN** a photo shows two 9-pocket pages, the right one higher, with a missed card on each
- **THEN** the missed cells are completed from the rows and columns of their own page

### Requirement: A frame over two foreshortened cards is split

On a photo with several cards, a frame that matches no card well SHALL be replaced by its two halves when both halves
look like cards and one of them matches a catalog card clearly better than the whole frame. A single card SHALL NOT be
split.

#### Scenario: A close-up at an angle

- **WHEN** two cards one above the other look like one card because of the perspective
- **THEN** the review screen has a row for each of the two cards

### Requirement: A basic energy is recognized by its type

When the nearest catalog card is a basic energy, the app SHALL rank basic energies by image and color, so that the
shown energy has the type of the card in the photo; reprints with the same colors SHALL keep the image order.

#### Scenario: A Fighting Energy

- **WHEN** a photo of a Fighting Energy is closest by image to a Grass Energy of another era
- **THEN** the shown card is a Fighting Energy
