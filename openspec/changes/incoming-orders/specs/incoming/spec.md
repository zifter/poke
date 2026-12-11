## ADDED Requirements

### Requirement: In-transit cards are stored in the sheet

Bought but not received cards SHALL be stored in the `Incoming` sheet: a row per order, card and variant with the columns
`card_id`, `name`, `set_id`, `set_name`, `number`, `rarity`, `variant`, `qty`, `received`, `order_id`, `shop`,
`price_eur`, `eta`, `note`, `image`, `added_at`, `deleted`, `uid`, `updated_at`, `synced_at`. In transit SHALL be
`qty − received` for rows without `deleted`. The sheet SHALL be created on setup or on the first send without changing other sheets.

#### Scenario: Old spreadsheet without the sheet

- **WHEN** the app syncs with a spreadsheet without the `Incoming` sheet
- **THEN** the collection and wishlist sync as before, and the "in transit" list is empty
- **AND** the sheet is created on the first send of an "in transit" row

#### Scenario: Upgrading the app from the previous version

- **WHEN** a version with IndexedDB 4 and unsent collection edits is installed and the app is upgraded
- **THEN** the database moves to version 5 with an empty `incoming` store; collection edits are kept and sent

### Requirement: "In transit" sync

Rows SHALL sync in the same `push`/`pull` as the collection, with a `uid` of the form `inc:<order_id>:<card_id>:<variant>`
and last-write-wins by `updated_at`. Offline, edits SHALL be kept on the phone and sent when the network appears.
The "unsent" mark SHALL be cleared only after the server confirms `incoming`.

#### Scenario: Offline

- **WHEN** an offline owner adds an order to "in transit" and the network appears later
- **THEN** the list is visible on the phone right away, and after the sync the rows appear in the `Incoming` sheet

#### Scenario: Old backend

- **WHEN** the upgraded app sends "in transit" rows to a backend that does not confirm them
- **THEN** the rows stay unsent and go out after the backend is updated

### Requirement: Receiving a card

Adding a card to the collection in any way SHALL decrease that card's in-transit quantity: first on a row of the same
variant, then on any, older orders first. The card dialog of an in-transit card SHALL show "In transit: N" and a "Received" button.
An order SHALL have a "Received all" action that adds all its cards to the collection with the binder rule "if the species slot is empty".
Receiving SHALL work offline.

#### Scenario: Scanning an arrived parcel

- **WHEN** an in-transit card is recognized in a photo and added to the collection
- **THEN** it is in the collection, goes into the binder if the species slot is empty, and disappears from "in transit"

#### Scenario: Received all

- **WHEN** the owner taps "Received all" on an order
- **THEN** all remaining cards of the order are added to the collection, and the order is shown as received

#### Scenario: The same card in two orders

- **WHEN** the owner confirms receipt in the selected order, and an older order has the same card variant
- **THEN** receiving decreases the remainder only in the selected order
- **AND** confirming an already received row again does not add another copy

#### Scenario: The receiving write was interrupted

- **WHEN** writing to the local database fails at the moment of receiving a card
- **THEN** the collection, order, wishlist and log keep their state from before the operation, and receiving can be retried

### Requirement: Adding to "in transit"

Bulk input SHALL let the user choose "In transit" and specify an order (name, shop, expected date); checked rows
SHALL be added to "in transit", not to the collection. The card dialog SHALL have a "Bought, in transit" button. Works offline.

#### Scenario: Pasting an order

- **WHEN** the owner pastes a list of card codes, chooses "In transit" and the order "CardTrader 1130"
- **THEN** the cards appear in "in transit" under this order; the collection does not change

### Requirement: "In transit" screen

The "Wishlist" tab SHALL have a "Wishlist / In transit" switch. The "In transit" screen SHALL group cards by order
with the in-transit count, total, date, the actions "Received all", "Copy" and row cancellation; tapping a card
opens the card dialog. The screen SHALL work offline.

#### Scenario: Viewing an order

- **WHEN** the owner opens "In transit"
- **THEN** they see orders with the number of cards in transit and the cards of each order

### Requirement: In transit counts as bought

For purchase planning, in-transit cards SHALL count as bought: the Pokédex marks the species "in transit" and does not show it
in the "Missing" filter; "Missing" and the set completion cost, the wishlist total and the estimate of new species in a purchase exclude them;
the scan check line shows "in transit: N". Ownership and the collection value SHALL be computed from the collection only.

#### Scenario: Set missing list

- **WHEN** a set card is in transit but not received yet
- **THEN** it is not in "Missing" or the completion cost, but it is not counted as owned either
