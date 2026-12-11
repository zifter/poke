## ADDED Requirements

### Requirement: The wishlist is stored in the spreadsheet

The wishlist SHALL be stored in the `Wishlist` sheet of the owner's Google Sheet: a row per card with the columns
`card_id`, `name`, `set_id`, `set_name`, `number`, `rarity`, `priority`, `max_price`, `note`,
`image`, `added_at`, `deleted`, `uid`, `updated_at`, `synced_at`. The sheet SHALL be created
on spreadsheet setup or on the first wishlist send, without changing existing sheets.
The phone SHALL store only a copy of the wishlist.

#### Scenario: An old spreadsheet without the sheet

- **WHEN** the app syncs with a spreadsheet that has no `Wishlist` sheet yet
- **THEN** the collection sync goes as before, and the wishlist comes back empty
- **AND** the sheet is created with a header on the first wishlist send

#### Scenario: A manual edit in the spreadsheet

- **WHEN** the owner changes a `Wishlist` row directly in the spreadsheet, for example sets `deleted` = TRUE
- **THEN** the row gets a `uid` and new timestamps, and after a sync the phone shows the change

### Requirement: The wishlist works offline

Adding a card to the wishlist and removing it SHALL work offline: the edit is saved
on the phone as unsent and counted in the unsent edits counter. When
online, the edit SHALL be sent automatically after a few seconds, when the network appears
and by the sync button.

#### Scenario: A shop without network

- **WHEN** an offline owner adds a card to the wishlist, and then the phone gets network
- **THEN** the wishlist on the phone shows the card right away, and after the network appears the row shows up in the `Wishlist` sheet

#### Scenario: Adding online

- **WHEN** the owner adds a card to the wishlist while online
- **THEN** the row is sent to the spreadsheet by the automatic sync after a few seconds

### Requirement: Wishlist sync

The wishlist SHALL sync in the same requests as the collection. Each row SHALL
have a permanent `uid` of the form `wish:<card_id>` and a last-modified time; on divergence
the later change SHALL win. Deletion SHALL be sent as the `deleted` flag,
not as the row disappearing. The phone SHALL clear the "unsent" mark only after
the server confirmed receiving the wishlist.

#### Scenario: Conflicting edits

- **WHEN** a card was removed from the wishlist on one device and later added on another
- **THEN** after both devices sync, the card is in the wishlist on both and in the spreadsheet

#### Scenario: One card on two devices

- **WHEN** the same card was added to the wishlist on two devices offline
- **THEN** the `Wishlist` sheet keeps one row for this card

#### Scenario: The backend is not updated yet

- **WHEN** the updated app sends the wishlist to an old backend that does not confirm it
- **THEN** wishlist edits stay unsent and go out after the backend is updated

### Requirement: The button in the card dialog

The card dialog SHALL have a "To wishlist" / "In wishlist ✓" toggle that adds
the card to the wishlist or removes it without closing the dialog or changing the chosen variant and binder.

#### Scenario: Adding from the card dialog

- **WHEN** the owner opens a card and taps "To wishlist"
- **THEN** the button changes to "In wishlist ✓", the dialog stays open, and the card appears in the "Wishlist" tab

### Requirement: The wishlist screen

A separate "Wishlist" bottom navigation tab SHALL show wishlist cards with image,
set code and number, a price estimate by the same formula as the collection, and an "✓ Owned" mark
for cards already in the collection. Tapping a card SHALL open the card dialog.
The screen SHALL work offline. All tabs SHALL fit within a 360px width.

#### Scenario: Opening a card from the wishlist

- **WHEN** the owner taps a card in the "Wishlist" tab
- **THEN** the dialog of this card opens with prices and the "In wishlist ✓" button

### Requirement: Wishlist total and actions

The wishlist screen SHALL show the purchase total for cards not yet in the collection
and the number of cards without a price. The screen SHALL allow sorting by price, by set and by date
added, removing a card from the wishlist and copying the purchase list.

#### Scenario: Purchase total

- **WHEN** the wishlist has three cards, one of which is already in the collection and another has no price
- **THEN** the total counts only the priced card that is not owned, and the screen reports one card without a price and one already owned

#### Scenario: Removing offline

- **WHEN** an offline owner taps "×" on a card in the wishlist
- **THEN** the card disappears from the screen, and the removal goes to the spreadsheet on the next sync

### Requirement: Buying removes the card from the wishlist

When a card is added to the collection — from the card dialog, by photo or by list — it SHALL
be automatically removed from the wishlist, and the app SHALL say so. A card added
to the wishlist while it is already in the collection SHALL stay in the wishlist with an "✓ Owned" mark
and not be included in the purchase total.

#### Scenario: Bought a card from the wishlist

- **WHEN** the owner taps "I have it" on a card from the wishlist
- **THEN** the card is added to the collection and removed from the wishlist, and a message says so
- **AND** the "To wishlist" button in the same dialog lets the user put the card back right away

#### Scenario: A batch by photo

- **WHEN** five cards were added by photo, two of which were in the wishlist
- **THEN** both are removed from the wishlist, and the message gives their number
