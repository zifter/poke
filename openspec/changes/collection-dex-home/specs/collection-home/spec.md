## ADDED Requirements

### Requirement: Visible collection progress

The app SHALL show living dex progress on the Pokédex screen accessed through the central tab and give Sets and Binders visible progress tiles on Collection.

#### Scenario: Browse offline
- **WHEN** a cached catalog and collection are available offline
- **THEN** the center tab shows only the Pokédex icon and label and opens a screen showing owned species over total species
- **AND** Collection shows started sets and binder counts with progress above the single search and gallery

### Requirement: Compact account and value summary

The app SHALL provide a storage status button opening the log and an expandable value summary when prices are enabled.

#### Scenario: Inspect prices
- **WHEN** the collector taps the estimate
- **THEN** the valuation note and price breakdown appear
- **AND** disabling prices hides the entire price disclosure
