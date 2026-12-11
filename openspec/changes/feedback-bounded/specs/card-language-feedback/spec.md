## ADDED Requirements

### Requirement: The feedback summary does not read the whole table

The summary SHALL be maintained on every write in the same transaction and SHALL match a full recount of the answers
table. A database of the previous version SHALL be recounted into the summary once, on first access. Offline, the feedback
dialog shows a send error, as before.

#### Scenario: Migrating from the old database

- **WHEN** a Durable Object of the previous version with answers but no summary table gets its first request
- **THEN** the summary is recounted once and matches the previous one

### Requirement: Feedback growth is bounded

Free text SHALL be kept for at most 180 days. At most 500 new devices per day and at most
20k answers in total SHALL be accepted; beyond that — a 429 response. Replacing a known device's answer SHALL NOT be limited by these caps.

#### Scenario: A script sends answers with new ids

- **WHEN** 500 answers from new devices arrived within a day
- **THEN** the next new answer gets 429, and the summary and earlier answers do not change

### Requirement: Feedback texts only with a long secret

`/api/feedback/messages` SHALL require an `ADMIN_TOKEN` of at least 32 characters, compare it in constant
time and limit attempts per IP.

#### Scenario: Token guessing

- **WHEN** more than 3 attempts per minute come from one IP
- **THEN** the extra ones get 429 without comparing the token
