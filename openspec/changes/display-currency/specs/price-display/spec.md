## ADDED Requirements

### Requirement: Display currency

The PWA SHALL show amounts in euros in the chosen currency (EUR, USD, GBP, PLN) at the rate from the catalog snapshot.
Conversion SHALL work offline with the saved rate. Marketplace values in the card dialog SHALL stay in their currency.

#### Scenario: Offline

- **WHEN** an offline user chooses GBP and the rate is already saved
- **THEN** the collection value and tile prices are shown in pounds

#### Scenario: No rate

- **WHEN** a currency is chosen whose rate is not in the snapshot
- **THEN** amounts are shown in euros, and settings hint that the rate will appear after the catalog updates

### Requirement: Rates in the catalog snapshot

The backend SHALL fetch ECB rates (USD, GBP, PLN) once a day and return them as the `fx` field in the catalog
snapshot and in pull. A source failure MUST NOT erase the previous rate.

#### Scenario: ECB unavailable

- **WHEN** the ECB request returned an error
- **THEN** the previous USD, GBP, PLN rates and their date stay in the snapshot

#### Scenario: New PWA and old backend

- **WHEN** the catalog snapshot came without the `fx` field
- **THEN** the PWA keeps the previously saved rate or shows euros, with no errors
