## ADDED Requirements

### Requirement: Caching and protection of public links

Viewing a public Drive link SHALL read the owner's spreadsheet at most once per 5 minutes per link, except
when the owner synced card edits. The Worker SHALL rate-limit views per IP.
A revoked link SHALL stop opening within 60 seconds, and its short code route SHALL be deleted.

#### Scenario: A viral link

- **WHEN** a link is opened hundreds of times a minute
- **THEN** the owner's spreadsheet is read at most once every 5 minutes; repeat views in a data center are served from the cache

#### Scenario: A script enumerates a link

- **WHEN** one IP requests views more than 60 times a minute
- **THEN** the Worker answers 429; other visitors are not affected

#### Scenario: The owner changed cards

- **WHEN** the owner synced a card edit
- **THEN** the next view in another data center shows the new data, and in the same one within 60 seconds

#### Scenario: Revoking a link

- **WHEN** the owner revokes a link
- **THEN** the snapshot and the short code route are deleted, and the link opens as disabled
