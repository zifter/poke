## ADDED Requirements

### Requirement: Reprints are told apart by the number strip

If by image several cards are nearly equal and they include reprints of the same artwork, the app SHALL
compare the bottom strip of the rectified card (number, set code and symbol, rarity) with the strips of those catalog cards
and put the card with the closest strip first. Matching SHALL run on the phone offline and without external libraries.
Image distances and confidence thresholds SHALL NOT change.

#### Scenario: One artwork in two sets

- **WHEN** the photo shows a card whose artwork is printed in two sets, and the image does not tell them apart
- **THEN** the card whose number and set symbol match the photo is first in the list
- **AND** the row, as before, suggests checking the choice and shows the second reprint among the options

#### Scenario: No strip index

- **WHEN** `strip.json` did not load
- **THEN** recognition works by image, as before, without an error
