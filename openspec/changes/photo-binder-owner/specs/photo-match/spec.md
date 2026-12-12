## MODIFIED Requirements

### Requirement: A card back is not shown as a card

On a photo of binder pages the app SHALL recognize the back of a card in a pocket by comparing it with stored back
references (artwork hash and colors) and SHALL NOT show a catalog card for it. The check SHALL run on the phone offline.
A card whose match is clear SHALL never be treated as a back. A recognized back SHALL be shown to the user as a card back
that has to be flipped over to be scanned; it SHALL NOT be added to the collection and SHALL NOT be silently dropped.

#### Scenario: Backs on a binder page

- **WHEN** a page has six cards and three pockets with the English card back facing up
- **THEN** the review screen has six card rows and three rows "card back — flip the card over to scan it", in reading order

#### Scenario: Gemini answers for a back

- **WHEN** Gemini returns a card for the pocket that local parsing marked as a back
- **THEN** the row stays a card back and no card is added for it

#### Scenario: No references

- **WHEN** `backs.json` is missing or was built for another descriptor grid
- **THEN** recognition works as before and no row is marked as a back

## ADDED Requirements

### Requirement: Placeholder inserts and empty pockets are not cards

On a photo of binder pages the app SHALL NOT show a card for a pocket that holds a printed placeholder insert (white
paper with a number, a drawing and a name) or for an empty pocket, including one with sleeve glare. The check SHALL run
on the phone offline and SHALL apply only to weak matches, so that a clearly matched card is never dropped.

#### Scenario: A page with placeholders

- **WHEN** a page has five cards and four pockets with printed placeholder inserts
- **THEN** the review screen has five card rows and nothing for the inserts

#### Scenario: An empty pocket with glare

- **WHEN** an empty pocket reflects a bright light in a large streak
- **THEN** no card is shown for it

#### Scenario: A white card

- **WHEN** a card with a pale or snowy artwork matches a catalog card well
- **THEN** it is shown as that card

### Requirement: A sideways shot is recognized

When a photo of binder pages arrives rotated by 90° (the phone was turned and the photo has no orientation tag), the app
SHALL recognize the cards in it: if the upright parse matches no card well, the photo SHALL be parsed turned by 90° in
both card orientations and the better result SHALL be shown, with frames in the coordinates of the original photo. A
photo whose upright parse matches a card well SHALL be parsed only once.

#### Scenario: A page shot with the phone turned

- **WHEN** a 9-pocket page is photographed so that the cards lie sideways in the photo
- **THEN** the review screen shows the cards of the page, not halves of cards matched to random cards

#### Scenario: An upright page

- **WHEN** a page is photographed upright and its cards match well
- **THEN** recognition takes the same time and gives the same rows as before
