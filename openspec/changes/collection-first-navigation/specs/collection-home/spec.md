## ADDED Requirements

### Requirement: collection first navigation

The collection interface SHALL preserve offline data and support these flows across all nine languages.

#### Scenario: Reduce navigation
- **WHEN** opening the app
- **THEN** show Collection, Scan and Wishlist and keep old routes, Sets, Pokédex, binders and Log reachable

#### Scenario: Unify search and sorting
- **WHEN** searching by name or code
- **THEN** show owned counts and prices unless hidden, and restore the sortable collection on clear

#### Scenario: Prioritize card actions
- **WHEN** opening a card
- **THEN** show quantity, selected price, variant and add action above collapsed reference data

#### Scenario: Prioritize storage
- **WHEN** opening settings
- **THEN** show storage before appearance and provide 44 px controls
