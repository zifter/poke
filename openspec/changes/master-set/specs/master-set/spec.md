## ADDED Requirements

### Requirement: Card finishes in the catalog

The catalog SHALL store for a card the list of finishes from TCGdex (`variants_detailed`) in the `finishes` column at the end of the
`Catalog` sheet, with Cardmarket and TCGplayer prices for special finishes. Collection SHALL run at most once every 30 days and MUST NOT
exceed 3000 card requests per day.

#### Scenario: Upgrading a sheet of the previous version

- **WHEN** the new Apps Script version runs on a `Catalog` sheet without the `finishes` column
- **THEN** the column is appended at the end, existing columns, prices and illustrators do not change, and before the first write
  a copy of the sheet is made

#### Scenario: Source unavailable

- **WHEN** TCGdex did not answer a set request
- **THEN** the set stays in the queue, and existing `finishes` values are not erased

### Requirement: A card in a special finish

The PWA SHALL let the user add a card to the collection and "in transit" in any finish from the catalog. The variant SHALL be written
as the finish key into the existing `variant` column. The estimate SHALL take this finish's price; without a price the finish MUST count as
an unpriced card. Adding SHALL work offline.

#### Scenario: Poké Ball offline

- **WHEN** an offline user chooses "Reverse · Poké Ball" in the card dialog and taps "Have it"
- **THEN** a row with `variant = reverse.pokeball` appears next to the existing rows of this card and goes to the sheet
  on the next sync

### Requirement: Master set progress

The set screen SHALL show "base" progress (as before) and "master" — all cards of the set in finishes of the `base`
and `master` tiers — and a mode with a list of such slots. A `normal`, `holo` or `promo` row SHALL count toward
an unfilled `normal` or `holo` of the same card if there is no exact finish.

#### Scenario: A holo rarity recorded as regular

- **WHEN** a card has only the `holo` finish and the collection has a row with `variant = normal`
- **THEN** this card's `holo` slot counts as filled

#### Scenario: Catalog without finishes

- **WHEN** the local catalog has no `finishes` field
- **THEN** the set screen shows only the base progress, as before

### Requirement: Collection compatibility

An upgrade MUST NOT change collection rows with old variants and MUST NOT lose unsent edits.
The `Cards` and `Incoming` sheets (Apps Script and Drive) MUST NOT get new columns.

#### Scenario: Upgrading a PWA with unsent rows

- **WHEN** a PWA of the previous version left unsent `normal`, `reverse` and `promo` rows, and the app was upgraded
- **THEN** the rows are in place with the `dirty` flag, master set progress counts them, and a new finish is added
  as a separate row

#### Scenario: An old PWA received a new finish

- **WHEN** a PWA of the previous version receives a row with `variant = reverse.masterball` during sync
- **THEN** the row is kept and shown with the variant key; other rows do not change
