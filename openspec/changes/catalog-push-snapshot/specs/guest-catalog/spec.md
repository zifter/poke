## ADDED Requirements

### Requirement: Sending the catalog snapshot from Apps Script

Apps Script SHALL send snapshots of the public catalog and price ranks to the Worker hourly with a `PUT` request carrying a token,
a known body length and the body's SHA-256, when sending is configured.
The Worker SHALL accept a snapshot only with a valid token, JSON type and a length within allowed limits,
streaming the body into R2.

#### Scenario: Regular send

- **WHEN** the hourly Apps Script trigger sends the catalog with a valid token and hash
- **THEN** the Worker puts it into R2 with source `push`

#### Scenario: Wrong token or corrupted body

- **WHEN** a `PUT /api/catalog` arrives with a foreign token or with a hash that does not match the body
- **THEN** the Worker answers with an error, and visitors keep getting the previous snapshot

### Requirement: Cron as a fallback

The Cron Worker SHALL pull the snapshot from Apps Script itself only when the snapshot is older than 3 h.

#### Scenario: Snapshot sent recently

- **WHEN** Apps Script sent a snapshot less than 3 h ago
- **THEN** Cron does not call Apps Script

#### Scenario: Sending not configured

- **WHEN** Apps Script has no `CATALOG_PUSH_URL` or `CATALOG_PUSH_TOKEN`, or the Worker has no secret
- **THEN** Apps Script sends nothing, and the Cron Worker pulls the snapshot itself when it is older than 3 h
