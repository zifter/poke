## Purpose

Help the owner compare English boosters and evaluate a known lot composition by living dex progress.

## ADDED Requirements

### Requirement: Booster comparison

The purchase screen SHALL compare several sets (the list of up to eight boosters comes from the booster-photo-compare change), show the number of missing species and how many of them are available at common or uncommon, show the species list and accept the price of each pack in euros. Species SHALL be determined from the whole collection, including local changes. For a complete catalog without needed species the screen SHALL show "Can be skipped for the living dex".

#### Scenario: Several cards of one species

- **WHEN** a set has two cards of a new species and a card of a species already owned from another set
- **THEN** the progress list contains one new species, and both of its cards count as fitting outcomes of their categories

### Requirement: Probability estimates

With a known composition and a complete catalog, the screen SHALL show the approximate chance of at least one new species in the main common and uncommon slots. For confirmed pull rates of individual categories the screen SHALL show per-category estimates and the source. Uncovered slots SHALL be marked explicitly. Without a profile or with an incomplete catalog the screen SHALL show the available composition data without percentages. Price comparison SHALL use only the same slot model.

#### Scenario: Fitting cards and trainers

- **WHEN** out of 16 Ultra Rares, including trainers, four fit and 6.44% of packs have the category
- **THEN** the estimate for this category is about 1.6%, with the source and the equal-print-frequency assumption stated

### Requirement: Lot with known cards

The screen SHALL accept a list of codes and numbers, highlight unambiguously matched cards, count unique missing species and, with a price entered, show euros per new species. Unconfirmed lines SHALL be visible and SHALL be excluded from the count. The evaluation SHALL leave the collection unchanged.

#### Scenario: Partially known composition offline

- **WHEN** an offline user evaluates a €12 lot with two confirmed new species and one unrecognized line
- **THEN** the screen shows two species, €6 per confirmed new species and the line that needs clarifying

#### Scenario: Local edit

- **WHEN** after loading the catalog the user adds a card offline and looks at the purchase evaluation again
- **THEN** its species counts as owned and the estimates are recomputed without a server request
