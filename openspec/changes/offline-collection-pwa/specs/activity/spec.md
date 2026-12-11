## Purpose
A separate log of collection actions and sync state, available on all devices and offline.

## ADDED Requirements

### Requirement: Collection change log
The app SHALL atomically save a local edit and an event with an ID, time, device, card and before/after values. Adding, quantity, variant and binder SHALL be reflected; replacing a card in a binder SHALL show both affected rows. A batch SHALL be shown as one expandable group. History SHALL start with the update, without made-up past actions.

#### Scenario: Removing the last copy offline
- **WHEN** the user taps "−1" on the last copy offline
- **THEN** the card gets quantity 0, the log shows 1 → 0 and the binder removal, and the event waits to be sent

### Requirement: Storing and syncing history
The Activity sheet SHALL be the source of shared history; the local copy SHALL work offline. Events SHALL be immutable; resending an ID SHALL NOT duplicate the record. Paged loading SHALL use an independent cursor. A send error SHALL keep local events. A new device SHALL get the previously recorded history. Secrets, photos and raw network error texts SHALL NOT be written to the log.

#### Scenario: Response lost
- **WHEN** the server recorded an event but the client did not get the response
- **THEN** resending keeps one record, and the confirmed event is no longer considered pending

### Requirement: Syncs and background jobs
The log SHALL show sync completion/errors, the number of received changes and conflicts. Catalog and price updates SHALL be grouped by the finished background job and have a separate filter. Manual edits of Cards SHALL be recorded with the available before/after values; an unknown previous value SHALL be marked explicitly.

#### Scenario: Another device
- **WHEN** a sync receives collection changes from another device
- **THEN** the shared events and the sync result are visible in the log without re-creating the original actions

### Requirement: Log screen
A separate tab SHALL show new events on top, the time, device, pending status and card links. Filters SHALL include my actions, binder, syncs, updates and everything; my actions SHALL be shown by default. A long history SHALL be shown in portions. Undo from the log is not part of this version.

#### Scenario: Viewing offline
- **WHEN** the user opens the log offline
- **THEN** they see the saved history and local pending events and can open a known card
