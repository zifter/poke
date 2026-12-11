## ADDED Requirements

### Requirement: Illustrator in the catalog

The catalog SHALL store the card illustrator in the `illustrator` column at the end of the `Catalog` sheet and return it in the catalog
snapshot and in pull. The import MUST NOT overwrite a non-empty value and MUST NOT erase a value with an empty source
response. Changed rows SHALL get a new `updated_at`.

#### Scenario: Upgrading a sheet of the previous version

- **WHEN** the new Apps Script version runs on a `Catalog` sheet without the `illustrator` column
- **THEN** the column is appended at the end, existing columns and prices do not change, and an extra catalog pass fills
  illustrators for known cards

#### Scenario: The source sent no illustrator

- **WHEN** a known card has no `artist` in the dump
- **THEN** the value in the sheet stays the same, and the row timestamp does not change

### Requirement: Illustrator filter

The PWA SHALL find all cards of an illustrator for the query `artist: name` and show an "Illustrators" section in the Pokédex
with "owned / total cards" progress. Search and the section SHALL work offline from the local catalog.

#### Scenario: Offline

- **WHEN** an offline user enters `artist: arita`
- **THEN** cards by the illustrator Mitsuhiro Arita from the local catalog are shown, newest sets first

#### Scenario: Old-version catalog

- **WHEN** the local catalog has no `illustrator` field yet
- **THEN** the "Illustrators" section says the list will appear after the catalog updates; other sections work
