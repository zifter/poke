## ADDED Requirements

### Requirement: Share screens open without the network
Send a link and My links SHALL render from local state without waiting for the server, and only creating, revoking and reissuing a link SHALL require the network. A network failure SHALL show a localized message with Retry, never a raw browser error.

#### Scenario: Send a link offline
- **WHEN** a connected collector opens Send a link with or without a connection
- **THEN** the form opens at once without any network request
- **AND** Create link without a connection shows a localized no-connection message with Retry and keeps the form

#### Scenario: My links offline
- **WHEN** a connected collector opens My links and the background refresh fails
- **THEN** the last known list stays on screen with a note that it may be outdated and a Retry

#### Scenario: Created link, list failed
- **WHEN** a link is created but the list after it cannot load
- **THEN** Retry reloads the list and does not create a second link
