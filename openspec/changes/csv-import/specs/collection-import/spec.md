## ADDED Requirements

### Requirement: Import on the device

The app SHALL import a collection from a CSV file on the device, offline and without signing in; the file SHALL NOT be sent anywhere.
It SHALL detect the layouts of Poke, Collectr, TCGplayer, TCG Collector, PriceCharting, Dragon Shield and Sorted by the header row, and SHALL accept
comma, semicolon, tab and pipe delimiters, quoted fields, UTF-8 with or without BOM, UTF-16 and Windows-1252.

#### Scenario: A known app

- **WHEN** the user chooses a Collectr export
- **THEN** the preview opens without further questions

#### Scenario: An unknown layout

- **WHEN** the header row matches no known layout
- **THEN** the user chooses which column is which and gets the same preview

#### Scenario: Not a collection file

- **WHEN** the file is a ZIP archive, not text, has no rows, is too large, or is our wishlist or orders export
- **THEN** the app says what is wrong and changes nothing

### Requirement: No silent guesses

A row SHALL be added by itself only if its set, number, name and finish agree with exactly one catalog card and finish. Every other row
SHALL be listed with the reason. The user SHALL be able to choose a card for it or leave it out, except for rows of other games, sealed
products, wishlist rows and rows without a usable quantity.

#### Scenario: The name does not fit the number

- **WHEN** the set and number point to a card with another name
- **THEN** the row is listed for checking and is not added until the user chooses a card

#### Scenario: A graded or non-English card

- **WHEN** the row has a grade or another language
- **THEN** it is listed with that reason and is not added by itself

### Requirement: Preview

Before writing anything the app SHALL show the number of copies to add, new cards, extra copies, copies already in the collection and rows to check, and
the list of cards to add.

#### Scenario: Leaving the preview

- **WHEN** the user closes the preview
- **THEN** the collection is unchanged

### Requirement: Quantities and repeated imports

By default the import SHALL top up each card and finish to the quantity in the file and never remove copies. The user SHALL be able
to add all copies instead. The app SHALL warn when the same content was already imported.

#### Scenario: The same file twice

- **WHEN** the user imports the same file again in the default mode
- **THEN** there is nothing to add

#### Scenario: Partly owned

- **WHEN** the collection has 1 copy and the file has 3
- **THEN** 2 copies are added

### Requirement: Undo

The app SHALL undo an import, also after a restart, by removing only the copies it added.

#### Scenario: A later purchase

- **WHEN** a copy of an imported card was added after the import and the import is undone
- **THEN** that copy stays

### Requirement: Other data stays

An import SHALL NOT change the wishlist or orders on the way, SHALL NOT count as an addition session in "Recently added", and SHALL NOT
change the price, note, date or binder of rows that already have copies.

#### Scenario: Recently added after an import

- **WHEN** the user bought 3 cards and then imports 500
- **THEN** the latest addition still shows 3 cards, and the overview shows 500 imported ones

#### Scenario: A card on the way

- **WHEN** an imported card is also in an order on the way
- **THEN** the order row stays open
