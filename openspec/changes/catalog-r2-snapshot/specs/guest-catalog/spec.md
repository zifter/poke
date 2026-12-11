## ADDED Requirements

### Requirement: Public catalog snapshot

The Worker SHALL serve the public catalog and price ranks from a snapshot in R2, refreshed on a schedule at least once an hour.
The Worker SHALL call Apps Script on a visitor request only when there is no snapshot.
A source response that is not complete JSON with the expected beginning SHALL NOT replace the previous snapshot.

#### Scenario: Regular request

- **WHEN** a visitor requests `/api/catalog` and the data center cache has no response
- **THEN** the Worker serves the snapshot from R2 with an ETag, without calling Apps Script

#### Scenario: Apps Script failure during refresh

- **WHEN** on schedule Apps Script answers with an error or truncated JSON
- **THEN** the previous snapshot stays and visitors get it

#### Scenario: First run without a snapshot

- **WHEN** there is no snapshot in R2 yet
- **THEN** the Worker takes the catalog from Apps Script, serves it and saves it to R2

#### Scenario: Repeat request

- **WHEN** the browser sends `If-None-Match` with the current ETag
- **THEN** the Worker answers 304 without a body
