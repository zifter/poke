## Purpose

Provide the shared catalog and a local personal collection to people opening the app for the first time.

## ADDED Requirements

### Requirement: First launch and offline

A PWA without a token SHALL load the shared catalog, current market prices, sets, species and booster prices. Guest edits SHALL be saved locally.

#### Scenario: Opening from a link

- **WHEN** a new user opens the app online
- **THEN** the catalog loads automatically; search and adding cards are available without sign-in

#### Scenario: Shop without network

- **WHEN** the connection drops after the catalog has loaded
- **THEN** the user sees the saved prices, can find a card and save a personal edit

#### Scenario: Empty cache offline

- **WHEN** a PWA opened for the first time cannot load the catalog
- **THEN** the interface explains that the initial download is needed and lets the user retry it

### Requirement: Private sync

The public route SHALL return only reference fields from the separate spreadsheet. A guest client SHALL send requests only for reference data and SHALL show where personal data is stored.

#### Scenario: Upgrading the installed app

- **WHEN** an app with a token and an unsent edit is upgraded
- **THEN** the edit is sent through the old API and removed from the queue only after confirmation

#### Scenario: A guest comes back online

- **WHEN** a guest has local edits and a connection appears
- **THEN** only the catalog is refreshed; edits stay on the device
