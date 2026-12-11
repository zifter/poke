## Purpose

Quickly add one card or a whole binder page to the collection from a photo when online,
with a mandatory review of what was recognized before adding.

## ADDED Requirements

### Requirement: Recognition only with network

The app SHALL offer photo scanning only when online. Offline, the scan
button SHALL be unavailable with a hint to enter the set code and number.
The app SHALL NOT save photos to recognize later: there is no photo queue.

#### Scenario: No network

- **WHEN** the phone is offline and the user opens scanning
- **THEN** the photo button is unavailable and the hint "enter the code and number" is shown
- **AND** the app saves no photos

#### Scenario: Network lost during recognition

- **WHEN** the recognition request failed because of the network
- **THEN** the app reports the error, the photo is discarded, and the collection does not change

### Requirement: Several cards in one photo

The app SHALL recognize all cards in the photo (from one to a 9-card binder page):
name, set code (if printed), number, set size from the number (`012/084`) and variant
(regular, holo, reverse holo), with a confidence score.

#### Scenario: A binder page

- **WHEN** the user photographs a binder page with 9 cards while online
- **THEN** the app shows a list of 9 recognized cards for review

### Requirement: Matching with the catalog

Recognized cards SHALL be matched with the local catalog: by set code and number, and for cards
without a printed code — by number, set size and name. If several cards fit, the user
SHALL be able to choose the right one.

#### Scenario: An old card without a set code

- **WHEN** the card `Charizard 4/102` is recognized without a set code
- **THEN** the app suggests Charizard #4 from 102-card sets

### Requirement: Review before adding

Nothing is added to the collection without confirmation. The review screen SHALL show for each
card the catalog image, the price and "already have N"; it SHALL allow unchecking, changing the variant
and the quantity. Low-confidence cards SHALL be marked and unchecked by default;
unrecognized ones are shown separately.

#### Scenario: Uncertain recognition

- **WHEN** the model returned a confidence below the threshold for a card
- **THEN** the card is marked "check the number" and not checked for adding

### Requirement: Secure storage of the recognition key

The plain key of the recognition service SHALL be stored only on the owner's device.
The spreadsheet SHALL store a copy encrypted in the browser for moving between devices;
the key SHALL NOT get into the spreadsheet, the repository or the app code as plain text.

#### Scenario: The key is not set

- **WHEN** the recognition key is not entered in settings
- **THEN** the app offers to enter it and does not send the photo

### Requirement: Fallback model under overload
Recognition SHALL retry a temporarily failed request to the main model once, then try gemini-3.8-flash and gemini-3.1-flash-lite without repeating the same models. Each request SHALL have a 20-second timeout. On no network, a key error or a balance error, attempts SHALL stop. The photo SHALL stay only in the memory of the current operation, without storage or a deferred queue. The interface SHALL show the model switch. The main model chosen by the user SHALL NOT change.

#### Scenario: The main model is overloaded
- **WHEN** the main model returns 503 twice
- **THEN** the same photo is immediately passed to the fallback model, and the result arrives on the regular review screen

#### Scenario: Balance or access
- **WHEN** Google returns 402, 401 or 403
- **THEN** other models are not called, and the user sees an explanation

#### Scenario: The network disappeared
- **WHEN** the device lost the network between attempts
- **THEN** the operation stops without a queue and without automatic sending after the network comes back
