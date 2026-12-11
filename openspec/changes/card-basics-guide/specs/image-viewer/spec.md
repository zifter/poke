## ADDED Requirements

### Requirement: Full-screen card image viewer

Tapping the image in the card dialog SHALL open a full-screen viewer over the card dialog
(in the top layer, as a separate `<dialog>`) with a high-resolution image on a calm backdrop.
The viewer SHALL work on Android (Chrome) and iPhone (Safari, PWA on the Home Screen).
The same viewer SHALL be used for example images in "Basics".

#### Scenario: View a card large online

- **WHEN** an online user taps the image in the card dialog
- **THEN** a high-resolution image opens full screen
- **AND** tapping ✕ closes the viewer; the card dialog with the chosen variant stays open

#### Scenario: View a card large offline

- **WHEN** an offline user taps the image in the card dialog
- **THEN** the viewer shows the image from the cache (high resolution if it was loaded before, otherwise the regular one)
- **AND** if the image is not cached, the viewer shows the caption "Image unavailable offline" and closes the usual way

### Requirement: Closing the viewer

The viewer SHALL close on a tap on the image or backdrop, the ✕ button, the Escape key
and a swipe down. After closing, the card dialog SHALL stay open in its previous state.
The browser's native zoom (pinch) SHALL NOT be blocked and SHALL NOT close the viewer.

#### Scenario: Closing with Escape

- **WHEN** the viewer is open over the card dialog and the user presses Escape (or the system "Back")
- **THEN** only the viewer closes; the card dialog stays open
