## Purpose

Store reference data and market prices separately from the owner's personal collection.

## ADDED Requirements

### Requirement: A separate catalog source

The backend SHALL store cards, set and species metadata, booster prices and price history in a separate Google spreadsheet viewable by link. Personal data and progress calculations SHALL stay in the private personal spreadsheet.

#### Scenario: Sync after the move

- **WHEN** an installed PWA with a cache of the previous version and an unsent edit syncs with the updated backend
- **THEN** the edit is confirmed by the existing protocol, and the catalog and prices come from the new spreadsheet using the existing cursor

#### Scenario: Offline after the move

- **WHEN** the device is offline during the move
- **THEN** search, saved prices and editing the collection keep working, and edits stay until the server confirms them

### Requirement: Safe move of the reference data

The migration SHALL keep all catalog rows and timestamps, including price history, and switch the source after checking the copy. The tabs of the original spreadsheet SHALL be kept.

#### Scenario: The move was interrupted

- **WHEN** creating, copying or checking fails before the switch
- **THEN** the old source is used on the next connection, and rerunning after a successful switch returns the already connected file
