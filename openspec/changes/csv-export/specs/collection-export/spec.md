## ADDED Requirements

### Requirement: Export to CSV on the device

The app SHALL save to a CSV file the collection (rows with quantity above zero), the wishlist (without deleted rows)
and "in transit" cards (rows not yet fully received). The file SHALL be built only from data on the device,
offline and without signing in to Google.

#### Scenario: Guest offline

- **WHEN** an offline guest taps "Export → Collection" in settings
- **THEN** the file `pokemon-collection-<date>.csv` with all collection cards is downloaded

#### Scenario: Online with Google Drive

- **WHEN** a Google Drive user taps "Export → Wishlist"
- **THEN** the file is built from the local copy; there are no server requests

#### Scenario: Empty list

- **WHEN** the chosen list has no cards
- **THEN** no file is downloaded; the app says there is nothing to export

### Requirement: An import-ready format

The file SHALL be UTF-8 with BOM, with a comma delimiter and headers in the first line (RFC 4180). The first columns
SHALL be `card_id`, `set_code`, `number`; collection columns: `card_id, set_code, number, name, set_name, rarity,
variant, condition, quantity, in_binder, purchase_price_eur, note, added_at, market_price_eur`. New columns MUST
only be appended at the end. Text starting with `=`, `+`, `-`, `@` SHALL start with an apostrophe.

#### Scenario: A note with a formula

- **WHEN** a card note contains `=HYPERLINK(...)`
- **THEN** the cell in the file starts with `'` and the spreadsheet shows it as text

#### Scenario: A card missing from the catalog

- **WHEN** a collection row refers to a card that is not in the local catalog
- **THEN** the row still gets into the file with the id, number and name from the row itself
