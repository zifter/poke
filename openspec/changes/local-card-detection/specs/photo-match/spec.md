## ADDED Requirements

### Requirement: Finding cards in a photo on the phone

The app SHALL find rectangles of upright cards in a photo offline and without external
libraries: a single card and up to 9 cards of a binder page, including in sleeves and under film.
Found cards SHALL be listed in reading order (rows top to bottom, left to right within a row).
A block of several cards with the same aspect ratio and a card half SHALL NOT be taken for a card.
A missing binder grid cell SHALL be completed from the edges of neighboring cards in its row and column.

#### Scenario: A 3×3 page

- **WHEN** the user photographs a binder page with 9 cards at an angle and with glare
- **THEN** the app finds the card frames and rectifies the perspective of each
- **AND** the first row of the review screen is the top-left card

#### Scenario: Empty pocket

- **WHEN** one pocket of the page has no card
- **THEN** the completed cell without a catalog match is not shown as a row

#### Scenario: A sideways card

- **WHEN** a card in the photo is rotated by 90°
- **THEN** local parsing does not find it; with network and a key Gemini finds it

### Requirement: Local image matching

For each found card the app SHALL compare the perceptual hash of the artwork window,
taken with perspective rectification, against the catalog image index. Among several possible card frames
the frame closest to the catalog SHALL be chosen.

#### Scenario: Frame confused with the pocket edge

- **WHEN** a pocket edge or the bottom text line produced a frame slightly larger or smaller than the card
- **THEN** the frame whose artwork window is closer to the catalog is chosen, and the card is recognized

#### Scenario: No image index

- **WHEN** the image index did not load
- **THEN** local parsing reports an error in the status, and with network and a key Gemini works as before

### Requirement: Checking by image confidence

A confident match (a margin over a card with a different name) SHALL be checked for adding with the mark
"found by image". A match without a margin SHALL offer candidates and SHALL NOT be checked.
If a similar artwork exists in several sets, the row SHALL require checking the set and number.

#### Scenario: Confident match offline

- **WHEN** offline, the card image confidently matched one catalog card
- **THEN** the row shows this card, is checked and labeled "found by image"

#### Scenario: A reprint with the same artwork

- **WHEN** the card artwork is the same in two sets
- **THEN** the row shows both cards to choose from, is not checked and asks to check the set and number

### Requirement: Merging with the Gemini answer

The Gemini answer SHALL be matched with local rows by frame overlap (IoU).
For a pair, the Gemini text matching SHALL be used with verification against both images — the local
rectified one and the one by the Gemini frame. The row SHALL be updated in place. Cards found only by Gemini
SHALL be appended to the end of the list. Local rows missing from the Gemini answer SHALL stay.

#### Scenario: Gemini found a missed card

- **WHEN** local parsing missed one card and Gemini returned it with a frame
- **THEN** a row for this card is added to the end of the review list

#### Scenario: Gemini fixes the number

- **WHEN** Gemini read a wrong number, and the local image confidently matched a card with the same name
- **THEN** the row shows the card found by image, is checked and labeled "image matched"

### Requirement: Manual edits during merging

Manual edits of a row (check mark, chosen card, variant, quantity) SHALL be kept when the Gemini answer
updates the row. An answer that arrives after the review is closed or confirmed SHALL be discarded.

#### Scenario: Edits before the Gemini answer

- **WHEN** the user unchecked the second row and set quantity 3 in the first, and then the Gemini answer arrived
- **THEN** the second row stays unchecked, the first has quantity 3, and the variant comes from the Gemini answer

#### Scenario: Review closed before the answer

- **WHEN** the user tapped "Add checked" or "Hide" before the Gemini answer
- **THEN** the answer that arrives later does not change the screen or the collection
