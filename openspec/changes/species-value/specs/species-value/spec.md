## ADDED Requirements

### Requirement: The value of a species

The app SHALL compute the value of a species as the median price of all its catalog cards that have a price, on the device and without
a network, and show it in the display currency on the Dex tile and above the cards of the species, without an expand step. Cards
without a price SHALL NOT count as zero.

#### Scenario: One very expensive card

- **WHEN** a species has cards at €1, €2 and €5000 and one card without a price
- **THEN** its value is €2, its dearest card is €5000 and 3 of 4 cards are reported as priced

#### Scenario: A card of two species

- **WHEN** a card belongs to two species
- **THEN** its price counts for both

#### Scenario: No prices for a species

- **WHEN** no card of a species has a price
- **THEN** the tile says that there is no price and the species has no place in the ranking

### Requirement: Broken and old prices

When the Cardmarket trend and 30-day average of a card differ more than 4 times, the app SHALL use the middle of the trend, the average
and a third price. Prices older than 45 days SHALL be used and their number shown; a price more than 365 days older than the newest
price in the catalog SHALL be left out.

#### Scenario: A broken trend

- **WHEN** a card has a trend of €0.02, an average of €588 and a TCGplayer price worth €650
- **THEN** €588 is used

### Requirement: Order of species

The Dex SHALL offer the orders by number, most valuable first, least valuable first, by the dearest card and by the value of the
user's cards, together with its filters. Species without the amount used for the order SHALL go last. The amount on the tiles SHALL
be the one the order uses, and the screen SHALL say which one it is.

#### Scenario: Least valuable first

- **WHEN** the user chooses "Least valuable first"
- **THEN** the species with the lowest value is first and species without a price are last

### Requirement: Hidden prices

With prices hidden the app SHALL show no species values and no orders by value.

#### Scenario: Prices are hidden after ordering by value

- **WHEN** the Dex is ordered by value and the user hides prices
- **THEN** the Dex is ordered by number, without amounts
