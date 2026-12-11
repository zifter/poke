## Purpose

Track my cards — variant, condition, quantity, the card in the binder — and know the value
of the collection at known prices.

## ADDED Requirements

### Requirement: Tracking cards

The collection SHALL store a row per (card, variant, condition) combination with a quantity;
adding the same combination again SHALL increase the quantity, "−1" SHALL decrease it.
A paid price and a note can be specified.

#### Scenario: A second copy

- **WHEN** the user adds a card that already exists in the same variant and condition
- **THEN** the quantity in the existing row increases by 1; no new row appears

### Requirement: One card per species in the binder

For each species there SHALL be at most one card marked "in binder". Marking a new card
SHALL remove the mark from the previous card of the same species. When adding a batch, a card SHALL automatically
go into the binder if its species does not have a card in the binder yet.

#### Scenario: Replacing in the binder

- **WHEN** Pikachu has card A in the binder and the user puts card B in the binder
- **THEN** Pikachu has only card B in the binder; card A stays in the collection as a duplicate

### Requirement: Collection value

The app SHALL show the collection value in euros: the sum over rows of "price × quantity",
where the price is the Cardmarket trend (for reverse holo — the reverse trend, if any), otherwise Cardmarket
avg30, otherwise TCGplayer market converted to euros at a fixed rate and marked "≈".
The app SHALL show how many cards have no price. The value SHALL be computed offline too.

#### Scenario: Some cards have no price

- **WHEN** 3 collection cards have no price at all
- **THEN** the total is computed from the rest, and "no price 3" is shown

### Requirement: List of my cards

The app SHALL show a list of my cards with prices, sorted by value and by date added.

#### Scenario: Most expensive on top

- **WHEN** the user chooses the "Most expensive" sort
- **THEN** the rows with the largest "price × quantity" come first

### Requirement: Collector app design
The app SHALL use a single digital album design: labeled navigation with icons, an expressive summary with real data, full-color cards and set thumbnails. Inline SVGs and system fonts SHALL be available offline; the design SHALL keep search, filters, sorting and the compact card dialog actions.

#### Scenario: Viewing on a phone
- **WHEN** the user opens the collection and goes to a set on a narrow screen
- **THEN** navigation and prices are readable, elements do not overflow the screen width, and owned cards are marked with a border

#### Scenario: Home screen icon
- **WHEN** Android crops the app icon to a circle or a rounded square
- **THEN** the white mark on the red background stays fully within the safe area; the manifest contains a maskable icon

### Requirement: Set logos
Set lists SHALL show the logo of the corresponding set instead of a random card, without cropping or distorting the aspect ratio. Without an image, the set code SHALL be shown. Loaded logos SHALL be cached for offline viewing.

#### Scenario: Viewing a set offline
- **WHEN** the user opens a previously viewed set offline
- **THEN** its logo loads from the cache; for an image not loaded before, the readable set code remains
