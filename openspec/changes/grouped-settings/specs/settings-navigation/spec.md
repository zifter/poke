## ADDED Requirements

### Requirement: Grouped settings navigation

The gear SHALL show a localized index with account status, preference values, collection tools, feedback and About. Each detail screen SHALL have a way back. Sign-out SHALL never receive initial focus.

#### Scenario: Connected account online

- **WHEN** a signed-in collector opens settings
- **THEN** the account replaces the invitation to connect and its screen offers the personal sheet, sign-out and disconnect everywhere with separate confirmations

#### Scenario: Offline access

- **WHEN** the device is offline
- **THEN** local settings and CSV exports remain available, Drive indicates unavailable access and manual sync reports its offline state

#### Scenario: Local data protection

- **WHEN** a guest requests a reset
- **THEN** local edits block deletion and otherwise confirmation is required

### Requirement: Immediate preferences

Language, theme, price visibility, currency and photo training consent SHALL apply immediately. Only Gemini text fields SHALL need explicit saving.

#### Scenario: Change language with a draft

- **WHEN** the collector leaves recognition and selects one of nine languages
- **THEN** the index reflects the new language and returning to recognition restores the unsaved draft
