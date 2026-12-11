## Purpose

Find any English card right in a shop without internet: by the set code and number on the card,
by species number or by name — and immediately see the price and whether it is in the collection.

## ADDED Requirements

### Requirement: Offline search by set code and number

The app SHALL find a card by the "CODE NUMBER" string from the card (for example `PBL 12`, `PBL 012/084`,
`me5 TG01`) using the local copy of the catalog, without network access. The set code is matched
case-insensitively against the printed set code and the set identifier; leading zeros of the number are ignored.

If one code matches several sets (for example `30C`), the app SHALL show
matches from all those sets.

#### Scenario: Card found offline

- **WHEN** the phone is offline and the user enters `PBL 12`
- **THEN** the app shows card #12 of the Pitch Black set with its image (if already cached), price and quantity in the collection

#### Scenario: Number with leading zeros and set size

- **WHEN** the user enters `PBL 012/084`
- **THEN** the result is the same as for `PBL 12`

#### Scenario: Unknown code

- **WHEN** the user enters a code no set has
- **THEN** the app says nothing was found and makes no network requests

### Requirement: Offline search by species and name

The app SHALL find offline all cards of a species by National Pokédex number (`25`, `#025`)
and cards by part of the name (`pikachu`).

#### Scenario: All cards of a species

- **WHEN** the user enters `25`
- **THEN** the app shows Pikachu cards from all catalog sets

### Requirement: Price and ownership in the result

For each found card the app SHALL show the approximate price from the latest price snapshot
in the spreadsheet with that snapshot's date, the number of copies in the collection and an "in binder" mark.
If there is no price, the app SHALL show a dash, not zero.

#### Scenario: A card without a price

- **WHEN** the found card has neither a Cardmarket nor a TCGplayer price
- **THEN** a dash is shown instead of the price

### Requirement: Adding to the collection offline

The app SHALL let the user add a found card to the collection offline; the change
is saved on the phone and sent to the spreadsheet on the next sync.

#### Scenario: Adding offline

- **WHEN** the phone is offline and the user taps "I have it" on a found card
- **THEN** the card is immediately counted in the collection, value and progress
- **AND** the app shows that there are unsent changes

### Requirement: Offline readiness of the app

The app SHALL open and work offline after it has synced with the spreadsheet
at least once. Card images already shown online SHALL stay
available offline; for images not in the cache, the app shows the card without an image.

#### Scenario: Launch offline

- **WHEN** the app has synced before and now there is no network
- **THEN** the app opens; search, collection, Pokédex and sets work

### Requirement: Promo numbers and editing the search

Search and matching SHALL accept hyphenated promo set codes (PR-SV, PR-SW)
and full promo numbers SWSH015, SM01, XY01, SVP001, keeping sets distinct.
A promo card SHALL be shown without a made-up set size denominator.

#### Scenario: A promo card offline

- **WHEN** the user enters PR-SV 001 or SVP001 offline
- **THEN** search finds the same Scarlet & Violet promo card

#### Scenario: Deleting the query during a sync

- **WHEN** the user erases CRI 12 and a background sync finishes
- **THEN** the typed text and focus are kept, and the previous card does not open
- **AND** the card dialog opens only on an explicit tap on a result

#### Scenario: No local edits

- **WHEN** a pull has finished and there are no unsent changes
- **THEN** the app does not start an endless loop of repeated syncs

### Requirement: Simple card adding
The app SHALL show card variants as visible mutually exclusive buttons "Regular", "Holo", "Reverse", "Promo / stamp". Condition, purchase price and note fields SHALL be absent from the dialog. Existing values in the collection SHALL be kept.

#### Scenario: Choosing a variant without a dropdown
- **WHEN** the user opens a card online or offline and chooses "Holo"
- **THEN** only this variant is selected, and adding saves the holo variant locally for sync

### Requirement: Full-color catalog
The app SHALL show images of all cards in their original color and opacity regardless of ownership. Ownership, quantity and binder SHALL be indicated by text under the card; owned cards SHALL also have a green border.

#### Scenario: Viewing missing cards
- **WHEN** the user browses a set's cards online or from the offline cache
- **THEN** missing cards stay in color with the "Missing" status, and owned ones have the "Owned" status

### Requirement: Compact card dialog
The dialog SHALL reserve the 63:88 image aspect ratio before loading; the set name SHALL open its catalog. Prices SHALL be shown compactly with currencies and reverses, without a source line; dates SHALL stay available on expand. Variants SHALL be chosen with a single-row radio selector on a phone.

#### Scenario: Slow image loading
- **WHEN** the card image is still loading
- **THEN** the reserved area keeps its height and the elements below do not shift

#### Scenario: Going to a set offline
- **WHEN** the user taps the set name in the card dialog offline
- **THEN** the card dialog closes and the locally saved catalog of that set opens

The image height in the dialog SHALL be limited by the available screen height (about 28%); a standard dialog with one variant in the collection SHALL fit on the owner's Android screen without scrolling. For expanded history and an enlarged system font, scrolling SHALL remain.

### Requirement: Explicit closing of the card dialog
The card dialog SHALL close with the "Close" button, the system "Back" button, or when following a set or Pokémon link. Adding a copy, "−1" and moving to the binder SHALL update the open dialog, keeping the chosen variant and scroll position. Tapping the backdrop SHALL NOT close the dialog. The set link SHALL close the card dialog and open the chosen set. Completion of an async write SHALL NOT reopen a dialog the user closed.

#### Scenario: Changing the quantity in an open card
- **WHEN** the user taps "−1" or adds a copy
- **THEN** the quantity updates, and the dialog stays open even after removing the last copy

#### Scenario: Moving to the binder
- **WHEN** the user taps "To binder" on an owned copy
- **THEN** the binder status updates inside the open dialog

### Requirement: Basic energies and energy sets
The catalog SHALL contain the SVE and MEE basic energy sets in full and unnumbered basic energies from boosters (2017, 2019, 2020, 2022) in their sets. An unnumbered energy SHALL be labeled with the set code and the © year and be found by the search "<type> <year>". Photo recognition SHALL choose the set of such an energy by the year in the © line; without a year the card SHALL require checking.

#### Scenario: MEE energy by code
- **WHEN** the user searches for "MEE 010"
- **THEN** Basic Fire Energy from Mega Evolution Energy is found

#### Scenario: An unnumbered energy in a photo
- **WHEN** the photo shows a Lightning Energy without a code and number with "©2022"
- **THEN** Lightning Energy of the Brilliant Stars set is chosen without a "check it" mark

### Requirement: The system "Back" button
The system "Back" button SHALL go one step back inside the app: the top dialog, then a nested screen (like the "←" button), then the "Collection" tab; only from there SHALL it leave the app. Going back with on-screen buttons SHALL NOT leave extra steps in the history.

#### Scenario: Back from a set
- **WHEN** a set is open from the "Sets" tab and the user presses the system "Back"
- **THEN** the set list is shown, a second "Back" switches to "Collection", and a third leaves the app

#### Scenario: Back from the card dialog
- **WHEN** the card dialog is open over a set and the user presses the system "Back"
- **THEN** only the card dialog closes; the set stays open

#### Scenario: Going back with an on-screen button
- **WHEN** the user opened a set and went back with the "←" button
- **THEN** the next system "Back" switches to "Collection" instead of opening the set again

### Requirement: Going to a Pokémon's cards
The species number and name in the card dialog SHALL be a link to all cards of that species. Following it SHALL close the dialog and use the same species number search as the Pokédex, including offline. For several species there SHALL be a separate link for each; trainers without a species SHALL have no link.

#### Scenario: Cetoddle
- **WHEN** the user taps "#0974 Cetoddle" in the card dialog
- **THEN** the dialog closes and the cards of species 974 from the local catalog are shown

### Requirement: Search by a set code alone
Search SHALL accept a code without a number, showing cards of all sets with that code. Cyrillic letters that look the same as Latin ones in a code SHALL be normalized to Latin.

#### Scenario: Code «30С» with a Cyrillic letter
- **WHEN** the user enters «30С» or 30C without a number
- **THEN** cards of the sets with code 30C are shown; a query with a number works too

### Requirement: Complete search result

Search SHALL count ownership across all found cards, show results in portions and let the user open a card with the keyboard, online and offline.

#### Scenario: Ownership among more than 300 results

- **WHEN** a collection card is beyond the first page of search results
- **THEN** the "Owned" counter and the ownership filter count it, and "Show more" opens the next results offline

#### Scenario: Choosing a card with the keyboard

- **WHEN** the user moves to a result or set tile with the Tab key
- **THEN** Enter and Space open the chosen card
