## ADDED Requirements

### Requirement: Friend's collection QR from the Scan screen

The Scan screen SHALL offer a "Friend's QR" mode that opens the offline collection receiver, with the same read-only
preview, saving and saved friends' collections as the share dialog. It SHALL work offline and for guests.

#### Scenario: Receiving from Scan

- **WHEN** a guest, offline, opens Scan → "Friend's QR" and scans a friend's animated QR
- **THEN** the read-only preview opens, it can be saved as a friend's collection, and after closing the preview the
  saved collection is listed in that mode

### Requirement: Card camera hint for a collection QR

While the card photo camera is open, the app SHALL detect a friend's collection QR frame and offer to switch to the
receiver. It SHALL NOT take a photo or change the photo flow on its own.

#### Scenario: Pointing the card camera at a friend's QR

- **WHEN** the card camera sees a frame with the `PC1:` prefix
- **THEN** an offer to receive the friend's collection appears, and a tap on it closes the card camera and starts the
  receiver in the "Friend's QR" mode
