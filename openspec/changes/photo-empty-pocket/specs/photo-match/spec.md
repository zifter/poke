## ADDED Requirements

### Requirement: An empty binder pocket is not shown as a card

On a binder page photo the app SHALL tell an empty pocket from a pocket with a card by the texture inside the frame
relative to the cards found by edges on the same page, and SHALL NOT show a catalog card for an empty pocket.
The check SHALL run on the phone offline and without external libraries. A card in a cell that the detector completed
from the grid SHALL stay in the result.

#### Scenario: An empty pocket on the page

- **WHEN** a photo of a 3×3 page has eight cards and one empty pocket
- **THEN** the review screen has eight rows; there is no row for the empty pocket

#### Scenario: The detector missed the edge of a real card

- **WHEN** the detector did not find a cell with a card by its edges and completed it from the grid
- **THEN** the card in this cell is recognized and shown, as before

#### Scenario: A single card

- **WHEN** the photo has one card
- **THEN** empty pocket filtering is not applied
