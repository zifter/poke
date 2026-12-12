## ADDED Requirements

### Requirement: Photo-first Scan with one QR mode

Scan SHALL open with Photo first and offer a Scan a QR mode supporting both animated transfers and shared links. Guests SHALL retain offline preview, saving and saved collections.

#### Scenario: Receiving from Scan

- **WHEN** a guest scans an animated code offline in QR mode
- **THEN** the guest can preview and save the collection separately

### Requirement: Animated transfer from Photo

The photo viewfinder SHALL offer the offline receiver on a PC1 frame without automatically taking a photo or changing modes.

#### Scenario: Switching to the receiver

- **WHEN** the user taps the PC1 offer
- **THEN** the photo camera closes and the QR receiver starts

### Requirement: Shared links in either camera

Both cameras SHALL offer to open Poke collection links from poke.zifter.dev and cards.zifter.dev in the local guest viewer only after confirmation and SHALL ignore unrelated codes.

#### Scenario: Opening a collection

- **WHEN** an online user accepts a current or legacy link for all or selected cards
- **THEN** the guest viewer opens with the scanned fragment

#### Scenario: Offline link

- **WHEN** a shared link is scanned offline
- **THEN** the camera explains that internet is required and stays open
