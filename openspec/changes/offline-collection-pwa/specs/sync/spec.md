## Purpose

Keep the owner's Google Sheet the single source of truth and the copy on the phone
up to date: send edits from the phone and receive spreadsheet changes when online.

## ADDED Requirements

### Requirement: The spreadsheet is the source of truth

The collection, card catalog, sets, prices and price history SHALL be stored in the owner's Google Sheet.
The phone SHALL store only a copy of this data and an image cache; any edit from the phone
SHALL eventually end up in the spreadsheet.

#### Scenario: A manual edit in the spreadsheet

- **WHEN** the owner changes a card's quantity directly in the `Cards` sheet
- **THEN** after the next sync the phone shows the new quantity

### Requirement: When to sync

The app SHALL sync: by a button; on launch, if online; when the network appears;
a few seconds after a local edit, if online. Offline the app SHALL
keep working and show the number of unsent edits.

#### Scenario: The network appeared

- **WHEN** 5 cards were added in a shop offline, and then the phone got network
- **THEN** the app sends the 5 edits to the spreadsheet by itself, and the unsent counter resets

#### Scenario: Sync button offline

- **WHEN** the user taps sync offline
- **THEN** the app reports there is no network and loses nothing

### Requirement: Conflict resolution

Each collection row SHALL have a permanent identifier and a last-modified time.
When the phone and the spreadsheet diverge, the later change SHALL win. Deletion
SHALL be sent as a row with quantity 0, not as the row disappearing.

#### Scenario: Conflicting edits

- **WHEN** the same row is changed in the spreadsheet and on the phone
- **THEN** after a sync both sides contain the later change

### Requirement: First database download

On the first sync the app SHALL download from the spreadsheet the whole catalog with prices, sets and
the species list; after that — only changes. Without the first sync the app SHALL explain
that the network is needed once.

#### Scenario: First launch

- **WHEN** the app is opened for the first time online and with a token
- **THEN** it loads the catalog from the spreadsheet and then works offline

### Requirement: Spreadsheet access

Requests to the spreadsheet SHALL require a secret token known only to the owner; requests
without a valid token SHALL be rejected without revealing data.

#### Scenario: Wrong token

- **WHEN** a request to the spreadsheet backend comes with a wrong token
- **THEN** the backend answers with an error and returns no data

### Requirement: Settings across devices

The app SHALL sync the Gemini key and model through the Settings sheet, encrypting them with
AES-GCM in the browser using a key derived from the sync token. The token and the connection URL
SHALL stay local. Whoever holds the token can decrypt the settings; changing the token
requires saving the key again on a device that has its local copy.

#### Scenario: A new device

- **WHEN** the owner enters the URL and a valid token on a new device online
- **THEN** the Gemini key and model load automatically without entering the key again
- **AND** empty fields of the new device do not overwrite the saved key

#### Scenario: An existing local key

- **WHEN** there are no shared settings yet, and a key is already saved on the device
- **THEN** the first sync saves its encrypted copy to the spreadsheet

#### Scenario: A change offline

- **WHEN** the owner saves the key or model offline
- **THEN** the changes stay local and are sent when the network appears
- **AND** on a conflict the later edit by device time wins

#### Scenario: A corrupted copy

- **WHEN** the saved copy fails the AES-GCM authentication check
- **THEN** the app reports an error and keeps the local key

#### Scenario: Wrong token

- **WHEN** a settings read or write request contains a wrong token
- **THEN** the server refuses without reading or changing Settings
