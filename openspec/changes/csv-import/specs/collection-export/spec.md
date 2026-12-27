## ADDED Requirements

### Requirement: The binder in the collection export

The collection file SHALL end with the column `binder_id`: `dex` for the Dex binder, the binder's id for another binder, empty for a card
outside binders. Import SHALL use it only if that binder exists and, for the Dex binder, the pocket is free.

#### Scenario: Round trip

- **WHEN** the user exports the collection and imports the file into an empty collection with the same binders
- **THEN** cards, finishes, conditions, quantities, prices paid, notes, dates and binders are the same
