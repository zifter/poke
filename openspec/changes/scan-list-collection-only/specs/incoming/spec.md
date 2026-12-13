## ADDED Requirements

### Requirement: Bulk input adds to the collection only

Bulk input SHALL add checked rows to the collection only; it SHALL NOT offer an "In transit" target or order fields.
This supersedes the bulk part of the requirement Adding to "in transit" in `incoming-orders`. Works offline.

#### Scenario: Pasting a list

- **WHEN** the owner pastes a list of card codes in Scan > List and adds the checked rows
- **THEN** the cards are added to the collection, and no "in transit" row is created
