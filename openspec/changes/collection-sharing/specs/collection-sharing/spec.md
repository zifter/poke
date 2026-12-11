## Purpose

The owner of a synced collection can show different people different card selections via independent links.

## ADDED Requirements

### Requirement: Independent links
The app SHALL let the owner create several named links, choose all cards or specific items, and disable each link separately.

#### Scenario: Compact collection summary
- **WHEN** the owner opens the "Collection" tab with the catalog loaded
- **THEN** the summary SHALL show the card count and the "Share" action in one block
- **AND** when there are priced copies, their total approximate value is shown next to the count

#### Scenario: Automatic name
- **WHEN** the owner selects the whole collection or checks individual cards and taps "Create link" with an empty name
- **THEN** the app assigns a name automatically and shows the link in the list

#### Scenario: Owner's name
- **WHEN** the owner enters their own name when creating a link
- **THEN** that name is shown in their link list and in the recipient page title

#### Scenario: Copying a link from a previous installation
- **WHEN** the owner copies a new or previously created link in the PWA on any of the supported domains
- **THEN** the view URL starts with https://cards.zifter.dev/ and keeps the selection identifier

#### Scenario: Short link
- **WHEN** the owner copies a link for Google Drive or the primary Apps Script
- **THEN** the app SHALL give a short URL on the primary domain with a random or random-derived identifier in the fragment and without the personal storage address
- **AND** the short and original links read the same selection and lose access together after revoking

#### Scenario: Two selections
- **WHEN** the owner creates links to the whole collection and to one item, then disables the second
- **THEN** the first keeps showing the whole collection, and the second no longer returns cards

#### Scenario: Upgrading the installed app
- **WHEN** the owner upgrades the app with an existing collection and creates the first link
- **THEN** the link shows the existing items, and the existing push/pull requests keep working

#### Scenario: No connection
- **WHEN** an offline owner tries to manage links
- **THEN** the app says a connection is needed and keeps the local collection

### Requirement: Viewing by link
The service SHALL show without sign-in only the items available by the link with a positive quantity from the current spreadsheet. The public response contains only the data needed to display cards.

#### Scenario: Collection change
- **WHEN** a new card is synced and the quantity of a selected item changes
- **THEN** on the next open the full link includes the new card, and the selective one reflects the quantity change of the selected item

#### Scenario: Opening offline
- **WHEN** a visitor opens the link offline
- **THEN** the viewer requires a connection and does not open the visitor's personal collection

### Requirement: Search in a published selection
The viewer page SHALL support search by name, set and number, combined filters by set and variant, sorting by name, by set and number or by quantity, and returning to the original order.

#### Scenario: Working with loaded cards
- **WHEN** the visitor changes the criteria after the selection has loaded, including after losing network
- **THEN** the page processes only the cards received via the link, shows the number of found items and copies or an empty-result message
- **AND** a reset restores the full contents and the original order of the selection

#### Scenario: Sorting by market price of a copy
- **WHEN** the visitor chooses "Most expensive first" or "Cheapest first"
- **THEN** the page SHALL order visible items by the price of one copy taking the variant into account, keeping unpriced items at the end in both directions
- **AND** for sorting the visitor receives ordinal ranks; amounts are not shown in the selection
- **AND** after the first load of ranks, switching direction and filtering work offline

### Requirement: Shared card gallery
The app SHALL show the personal collection and a published selection in the same grid format.

#### Scenario: Personal view
- **WHEN** the user opens "All my cards" from the collection summary
- **THEN** they see all local items with a positive quantity, including unsynced ones
- **AND** search, filters and sorting by available local prices work without a connection and without creating a link

#### Scenario: Filter placement
- **WHEN** the user opens the personal or public gallery
- **THEN** on a wide screen the filters are to the left of the cards, and on a narrow one they expand above the cards
- **AND** the reset button is at the top of the panel

#### Scenario: Viewing and selecting from the gallery
- **WHEN** the owner selects items for a link and changes the search criteria
- **THEN** the selection is kept until confirmed, and the ready link can be opened, copied and, where the device supports it, shared
- **AND** search is visible with collapsed filters, and images in the published gallery open large

#### Scenario: First screen and counters
- **WHEN** the owner opens a collection with cards
- **THEN** after the quick search a row of the latest added cards is shown with a jump to the full gallery
- **AND** counters distinguish items, copies and species; single copies are not marked with a multiplier
- **AND** for a connected collection, when offline with local unsent changes, the app says the changes are saved on the device
