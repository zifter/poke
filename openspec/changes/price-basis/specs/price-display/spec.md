## ADDED Requirements

### Requirement: Explaining the price in the card dialog

The card dialog SHALL show a "What the price is based on" block: the source and snapshot date, Cardmarket (from, 30-day average,
trend), TCGplayer market and which value the app's estimate uses. The block SHALL be built only from the catalog
on the device and work offline.

#### Scenario: Offline

- **WHEN** an offline user opens a card with prices
- **THEN** the block shows the source, snapshot date and marketplace values from the local catalog

#### Scenario: Little data

- **WHEN** the card has only a TCGplayer price, or the Cardmarket trend and 30-day average differ more than twofold
- **THEN** the block is expanded and marked "little data"

#### Scenario: Old snapshot

- **WHEN** the latest price date is more than 45 days old or the date is unknown
- **THEN** the block is expanded and marked "old snapshot"

### Requirement: "Check" links

The card dialog SHALL provide links to search for the card on Cardmarket, TCGplayer and eBay sold listings. The app MUST NOT
request or parse marketplace pages; links open in a new tab without passing the referrer.

#### Scenario: Checking on eBay

- **WHEN** the user taps "eBay (sold)"
- **THEN** an eBay search by the card's name, number and set opens with the sold listings filter
