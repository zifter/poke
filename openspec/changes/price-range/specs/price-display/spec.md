## ADDED Requirements

### Requirement: Price range by exact printing

The app SHALL show, for a card in a given printing (normal, holo, reverse or a special finish key), the lowest Cardmarket
listing and the trend of that same printing as named numbers ("Listings from X · Trend Y"), built only from catalog fields on
the device. When only one value exists, the app SHALL show one labeled number.

#### Scenario: Base printing with both values

- **WHEN** a holo card has Cardmarket low €0.05 and trend €0.61
- **THEN** the card dialog shows "Listings from €0.05 · Trend €0.61" with the source and snapshot date, and the tile shows "€0.05–€0.61"

#### Scenario: Offline

- **WHEN** an offline user opens a card
- **THEN** the range is shown from the local catalog without any request

### Requirement: No mixing of printings

The app MUST NOT pair or replace a printing's value with another printing's value. A reverse printing MUST NOT use the base
low, trend, 30-day average or market.

#### Scenario: Reverse without its own low

- **WHEN** the user views the reverse printing of a card that has a base low but only a reverse trend
- **THEN** only "Trend" with the reverse trend is shown, and the base low is not shown

#### Scenario: Reverse without any reverse price

- **WHEN** a card has base prices but no reverse trend and no reverse TCGplayer market
- **THEN** the reverse printing shows "No price"

### Requirement: Low above trend is not a range

When the lowest listing is above the trend, the app SHALL show two named numbers and MUST NOT render them as a range.

#### Scenario: Low above trend

- **WHEN** the lowest listing is €3.00 and the trend is €2.50
- **THEN** the app shows "Listings from €3.00 · Trend €2.50" and the tile shows two short named numbers, not "€3.00–€2.50"

### Requirement: Collection totals by listings and by trend

The home screen SHALL show two sums over the same owned copies — by lowest listings and by trend of each copy's own printing —
and coverage: how many copies have both values, how many have only a trend (with their own sum), only a listing, or no price.
A copy with one value MUST NOT contribute a zero to either bound. Totals SHALL use the display currency and SHALL be hidden in
"no prices" mode.

#### Scenario: Mixed coverage

- **WHEN** the collection has 2 copies with both values, 3 reverse copies with only a reverse trend and 1 copy without a price
- **THEN** the totals count only the 2 copies and the coverage line reads "both prices for 2 of 6 copies; 3 trend only (…); 1 without a price"

#### Scenario: Hidden prices

- **WHEN** "no prices" mode is on
- **THEN** neither total, nor the card range panel, nor tile ranges are shown
