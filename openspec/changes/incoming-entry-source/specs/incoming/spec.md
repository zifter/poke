## ADDED Requirements

### Requirement: Entry distinguishes a separate card from a parcel card

When a card being added has an open "in transit" row, the PWA SHALL offer a choice between a separate card and a card from the parcel,
in the card dialog, Scan > List and the photo scanner. A separate card SHALL be added without changing any in-transit row. A card from
the parcel SHALL close in-transit copies of that card: the same variant first, then any, older orders first. This supersedes the rule
of `retire-on-the-way` that adding a card never changes these rows.

#### Scenario: A separate card

- **WHEN** the user adds a card that is on the way as a separate card
- **THEN** the card is added to the collection and every in-transit row keeps its stored values

#### Scenario: A card from the parcel

- **WHEN** the user adds the same card as a card from the parcel
- **THEN** the card is added and one in-transit copy becomes received

#### Scenario: Entering lists in a row

- **WHEN** the user has not chosen anything in this session
- **THEN** a checked list or scan is added as separate cards
- **AND** a changed choice is kept for the next lists, visible and changeable, until the app restarts

### Requirement: Entry shows duplicates on the way

The card dialog and every list or scan row SHALL show open in-transit rows of the same card and, separately, of other cards of the same
species (another set or number). It SHALL work offline and SHALL NOT require expanding a section.

#### Scenario: The same species from another set

- **WHEN** the user enters a Base Pikachu while a 151 Pikachu is on the way
- **THEN** the 151 Pikachu is shown with its set, number and order, and no choice is offered

### Requirement: Orders can be received

While there are "in transit" rows, Wishlist SHALL offer an "On the way" screen with orders. "Received" on a card of an order SHALL close
only that row; "All received" SHALL add all remaining cards of that order after a second tap. This supersedes the rule of
`retire-on-the-way` that no screen shows these rows; the app still SHALL NOT create them, mark tiles or species, or count them in
"Missing" filters and purchase evaluation.

#### Scenario: The same card in two orders

- **WHEN** the user receives the card from the second order
- **THEN** the row of the first order stays open
