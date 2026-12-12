## ADDED Requirements

### Requirement: simplify empty home

The collection interface SHALL preserve offline data and support these flows across all nine languages.

#### Scenario: Simplify the first visit
- **WHEN** a guest has no cards
- **THEN** show a single code field, photo action and local storage note without empty lists or a summary, with offline QR sharing available separately

#### Scenario: Display the first addition
- **WHEN** a card is saved
- **THEN** show it on the next home render without a reload

#### Scenario: Test offline access
- **WHEN** the catalog is unavailable
- **THEN** keep saved cards and existing binders accessible
