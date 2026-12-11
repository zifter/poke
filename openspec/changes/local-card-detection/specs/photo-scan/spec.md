## REMOVED Requirements

### Requirement: Recognition only with network

**Reason**: the owner asked for local recognition (2026-11-24): a photo is recognized on the phone
and offline; Gemini joins as a boost with network and a key.

**Migration**: the photo button is always available. Offline and without a key, local parsing works.
The ban on storing and queuing photos moves to the requirement "A photo is processed immediately and only in memory".

## ADDED Requirements

### Requirement: A photo is processed immediately and only in memory

The app SHALL process a photo right after it is taken and only in the memory of the current operation.
The app SHALL NOT store the photo, its pixels or card crops in IndexedDB, a cache, the sheet
or the log. The app SHALL NOT queue the photo and SHALL NOT send it to Gemini later,
when the network appears.

#### Scenario: No network

- **WHEN** the phone is offline and the user photographs a binder page
- **THEN** the photo button is available, cards are recognized on the phone, and the review screen shows the result
- **AND** the photo is not stored and does not wait for the network

#### Scenario: Network lost during the Gemini request

- **WHEN** the Gemini request failed because of the network after the local result was shown
- **THEN** the local result stays on screen with a Gemini error message
- **AND** the photo is discarded, there is no later resend, and the collection does not change without confirmation

### Requirement: Local recognition first

The app SHALL recognize cards in a photo on the phone and show the result on the review screen
without waiting for the network. With network and a Gemini key the app SHALL send the same photo to Gemini
at the same time as local parsing and SHALL merge the answer with the local result. Offline or without
a key the app SHALL run only local parsing and show why Gemini is not involved.

#### Scenario: Network and key available

- **WHEN** the user shoots a binder page online with a Gemini key
- **THEN** local parsing rows appear right away with the status "Gemini is refining…"
- **AND** after the Gemini answer the rows update in place, and the status shows "Gemini: verified"

#### Scenario: No key

- **WHEN** no Gemini key is set and the user photographs a card
- **THEN** the review screen shows the local result and the status "no Gemini key — image only"

#### Scenario: Upgrade from the previous version, offline

- **WHEN** the app was upgraded to this version online, and then the user photographs cards offline
- **THEN** the image index and the detector come from the offline shell, and local recognition works
- **AND** local data and unsent edits are untouched: IndexedDB does not change
