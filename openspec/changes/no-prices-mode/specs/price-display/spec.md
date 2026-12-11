## ADDED Requirements

### Requirement: "No prices" mode

The app SHALL offer a "Hide prices" checkbox in settings. With the checkbox on, the app MUST NOT show
market prices and totals computed from them, and MUST NOT offer price sorting. The user's own amounts
(purchase price, wishlist "up to") SHALL stay. The checkbox SHALL work offline.

#### Scenario: Turning it on offline

- **WHEN** an offline user checks "Hide prices"
- **THEN** the home page, sets, the card dialog and the wishlist are shown right away without prices and totals

#### Scenario: Turning it off

- **WHEN** the user unchecks the checkbox
- **THEN** prices come back; the Gemini key and model in the shared settings do not change

#### Scenario: Token sync

- **WHEN** the checkbox is turned on on one device with the legacy token sync and the network is available
- **THEN** after the shared settings sync, prices are hidden on another device with the same token too

### Requirement: /shared respects the viewer setting

The `/shared` page SHALL read the "no prices" setting from the app's IndexedDB on this device and, with the setting
on, MUST NOT offer price sorting. The page MUST NOT create the app database if it does not exist.

#### Scenario: A viewer without the app

- **WHEN** the link is opened in a browser without the app
- **THEN** the `pokedex` database is not created, and price sorting is available

### Requirement: Shared settings compatibility

The `noPrices` field SHALL be optional in the shared settings document. A document without the field SHALL be read as
"prices are shown".

#### Scenario: Upgrade from the previous version

- **WHEN** after an upgrade the app reads shared settings saved by the previous version without `noPrices`
- **THEN** prices are shown; the Gemini key and model are unchanged
