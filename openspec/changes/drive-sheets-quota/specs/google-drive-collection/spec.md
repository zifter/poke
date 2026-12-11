## ADDED Requirements

### Requirement: Saving Sheets API quota

A Drive sync without edits SHALL make at most one Sheets API read if the sheets were not changed by hand.
Automatic sync without local edits SHALL run at most once every 5 minutes; a manual sync and
sending edits SHALL run immediately.

#### Scenario: Frequent network events

- **WHEN** the phone loses and regains network several times a minute and there are no edits
- **THEN** the app calls Drive at most once every 5 minutes

#### Scenario: Sheet deleted by hand

- **WHEN** the user deleted the Wishlist sheet in their spreadsheet
- **THEN** the next sync recreates the sheet and succeeds

### Requirement: Partial log

The server SHALL accept an optional `activitySince` field and return only log rows received after it
(with a 10-minute margin) and all rows sent in this request. Without the field the server SHALL return the whole log.

#### Scenario: Regular sync

- **WHEN** the client already got the log and sends a new entry
- **THEN** the response contains only new log rows and the confirmation of the sent one

#### Scenario: Old PWA

- **WHEN** an installed old PWA syncs without the `activitySince` field
- **THEN** it gets the whole log, as before
