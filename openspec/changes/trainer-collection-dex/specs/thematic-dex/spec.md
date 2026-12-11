# Spec Delta

## Purpose

Show the progress of themed collections of English physical cards and help choose missing editions.

## ADDED Requirements

### Requirement: Themed Pokédex sections

The Pokédex SHALL offer the sections "Pokémon", "Trainers", "Stadiums", "Items" and "Energies". The new sections SHALL have search, a counter of collected items and the filters "All", "Owned", "Missing". Items SHALL have Item and Pokémon Tool filters, energies SHALL have basic and special energy filters.

#### Scenario: Several editions of a stadium
- **WHEN** one of several editions of Temple of Sinnoh is owned
- **THEN** the stadium counts as one collected item, and the editions list shows the ownership and price of each card from the catalog

#### Scenario: Cards of one character
- **WHEN** the user opens Brock or Giovanni
- **THEN** editions with an established character are shown together, and Pokémon cards with the character's name in the title are available in a separate block

#### Scenario: A generic Supporter title
- **WHEN** editions of Boss’s Orders can be attributed to Giovanni and Ghetsis
- **THEN** they count toward their characters, and editions whose character is not known yet can be opened as a separate row outside the counter

#### Scenario: Basic energies
- **WHEN** the catalog has several designs of the basic Fire Energy
- **THEN** they make up one Fire Energy item, and special energies are grouped by name

### Requirement: The latest release of a card group
The card of a trainer, stadium, item or energy and search results by Pokémon number SHALL show a "Latest release" line with the most recent set by release date among the group's cards and its date. The set name SHALL be a link that opens this set. If no set of the group has a known release date, the line SHALL NOT be shown.

#### Scenario: Pokémon cards by number
- **WHEN** the user searches for "2" or opens a species from the Pokédex
- **THEN** above the results "Latest release: <set> (<code>), <date>" is shown, and tapping the set opens it

#### Scenario: Search by name
- **WHEN** the user searches for "pikachu"
- **THEN** the "Latest release" line is not shown

### Requirement: Catalog updates and working offline

Apps Script SHALL store subtypes and confirmed character links at the end of the Catalog sheet, backfill existing records during background processing and pass the metadata through pull. The PWA SHALL build themed progress from the local copy, including unsynced collection changes.

#### Scenario: Upgrading an old installation
- **WHEN** the previous PWA is installed with a local catalog and an unsent edit, and the spreadsheet still has the old columns
- **THEN** the installed app keeps working, the new version shows the existing data until it gets the new fields, and the first sync after enrichment extends the catalog without dropping less recent data or losing the edit

#### Scenario: A synced catalog offline
- **WHEN** the user opens a themed section in airplane mode or adds a local card from the list
- **THEN** search, editions, the last saved prices and progress are available and account for the local edit
