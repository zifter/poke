## ADDED Requirements

### Requirement: In-transit rows are retired from the interface

The PWA SHALL NOT show or create "in transit" rows and SHALL NOT count them in "Missing" filters or purchase evaluation.
Adding a card SHALL NOT change these rows. This supersedes the interface requirements of `incoming-orders`.

#### Scenario: Upgrading with open orders

- **WHEN** an app with "in transit" rows from an earlier version is upgraded
- **THEN** no screen shows them, the rows keep their stored values, and unsent rows are still sent on the next sync

#### Scenario: Adding a card that was on the way

- **WHEN** the user adds a card that has a legacy "in transit" row
- **THEN** the card is added to the collection and the row is not changed

### Requirement: Stored in-transit rows are kept

Rows stored by earlier versions SHALL stay in IndexedDB, sync through `incoming` push/pull and the `Incoming` sheet,
and move with the user's data. Settings SHALL offer the "In transit" CSV export while any row is still in transit.

#### Scenario: Getting the data out

- **WHEN** some legacy row is still in transit
- **THEN** Settings offers the "In transit" CSV export next to the collection and wishlist
