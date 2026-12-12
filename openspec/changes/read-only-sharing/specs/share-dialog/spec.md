## ADDED Requirements

### Requirement: Direct sharing controls
Share screens SHALL show controls without disclosures or repeated summaries.

#### Scenario: Phone form
- **WHEN** the owner opens Send a link at 360 by 740 in English or Russian
- **THEN** scope, one audience line, expiry when supported (default Never), optional name and Create link fit without scrolling

#### Scenario: Existing links
- **WHEN** the owner opens My links
- **THEN** supported management actions are visible and still require confirmation

### Requirement: Read-only shared collections
Shared links SHALL support viewing without a guest submission flow or an owner inbox.

#### Scenario: Existing guest link
- **WHEN** a guest opens a valid short or legacy link
- **THEN** the shared gallery opens with search and filtering

#### Scenario: Retired operations
- **WHEN** an old client attempts to submit or manage a trade request
- **THEN** the service rejects the operation without reading, migrating or deleting historical requests
