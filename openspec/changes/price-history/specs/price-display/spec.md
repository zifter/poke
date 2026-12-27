## ADDED Requirements

### Requirement: Age of a price

A price SHALL be marked as an old snapshot when its latest marketplace date is more than 30 days old or unknown. This replaces the 45 days of
"Explaining the price in the card dialog".

#### Scenario: A price of five weeks

- **WHEN** the latest marketplace date of a card is 35 days old
- **THEN** the price block is marked "old snapshot"
