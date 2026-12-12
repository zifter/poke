## ADDED Requirements

### Requirement: Offline collection QR

The app SHALL let a user show the whole collection or selected cards to a nearby phone as an animated QR code, with
no network on either phone and without an account. The transferred data SHALL contain only card ids, variants,
quantities, an optional title and the day it was made.

#### Scenario: Showing cards at a meetup without signal

- **WHEN** the owner, offline, opens "Show my cards as QR" and confirms the whole collection
- **THEN** an animated QR code of small frames is shown, and no network request is made

#### Scenario: No personal data

- **WHEN** a collection row has a purchase price and a note
- **THEN** the transferred snapshot contains neither

### Requirement: Fountain-coded frames

The frames SHALL let the receiver rebuild the snapshot from any sufficient set of frames, in any order and starting at
any frame, and SHALL be checked by a checksum before use. A frame of a newer format SHALL be refused with a message to
update the app.

#### Scenario: Missed frames

- **WHEN** the receiver's camera misses some frames
- **THEN** the receiver keeps collecting later frames and completes the transfer without a restart

### Requirement: Read-only preview and saved friends' collections

The receiver SHALL scan with the camera screen, using the browser's barcode detector where available and a bundled
decoder otherwise. It SHALL then show a read-only preview built from its own catalog and image cache. The receiver MAY
save the preview under a name. A saved friend's collection SHALL be kept apart from the user's own collection, SHALL
never be synced, and SHALL open again offline.

#### Scenario: Saving a friend's collection

- **WHEN** the receiver saves a scanned collection as "Mia"
- **THEN** "Mia" appears under "Friends' collections", the user's own collection is unchanged, and "Mia" opens offline

#### Scenario: A card the receiver does not know

- **WHEN** the snapshot has a card from a set missing in the receiver's catalog
- **THEN** the preview shows it by its id instead of dropping it

### Requirement: Images for offline

While online, the receiver MAY save the images of a received collection's cards, or of a whole set, for offline viewing.
Already cached images SHALL be skipped.

#### Scenario: Preparing for an offline meetup

- **WHEN** the user taps "Save" for a set while online
- **THEN** the set's card images are cached and show later without network
