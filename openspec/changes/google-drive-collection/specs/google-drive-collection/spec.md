## Purpose

Sync personal collections with Google Sheets owned by the users.

## ADDED Requirements

### Requirement: Connecting Google Drive

The app SHALL request access to a dedicated file via `drive.file` and SHALL bind local edits to the confirmed account.

#### Scenario: Signing in again and a second device

- **WHEN** the user connects the same account on another device
- **THEN** the app finds their spreadsheet and loads the personal data

#### Scenario: Signing in with another account

- **WHEN** the account differs from the local profile's account
- **THEN** the app SHALL keep the local data and SHALL refuse to send

#### Scenario: No connection

- **WHEN** the network drops or consent is revoked
- **THEN** local search and editing stay available; edits wait for the connection to come back

### Requirement: Migration and edit confirmation

The app SHALL migrate existing rows and the log and SHALL keep changes until the server confirms them.

#### Scenario: The owner upgrades the installed PWA

- **WHEN** the owner confirms the migration after reconciling with the old spreadsheet
- **THEN** the collection, binders, wishlist, orders and log are moved to the personal Google spreadsheet, including unsent edits

#### Scenario: Response lost after a write

- **WHEN** the device repeats the same request after a dropped connection
- **THEN** rows in the spreadsheet are not duplicated, and the saved local edits get confirmed
