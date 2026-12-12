## ADDED Requirements

### Requirement: Choose a sharing task
The app SHALL separate Send a link, Without internet and My links and SHALL only create links on explicit submission.

#### Scenario: Connected collector
- **WHEN** a connected collector opens Share
- **THEN** the chooser shows all three tasks without revealing a QR code or incoming requests
- **AND** each task offers a way back

#### Scenario: Guest
- **WHEN** a guest opens Share
- **THEN** nearby QR transfer opens directly without requiring an account

#### Scenario: Offline collector
- **WHEN** a connected collector opens Share offline
- **THEN** creation is disabled and nearby transfer and cached links remain accessible

#### Scenario: Share a link
- **WHEN** the collector creates a link or chooses an active link
- **THEN** the result offers QR, copy, guest preview and system sharing where supported
- **AND** revocation and reissue require confirmation in My links

### Requirement: Trade inbox
Collection SHALL provide a dedicated trade inbox for connected collectors.

#### Scenario: New trade
- **WHEN** new requests are available
- **THEN** their count appears on the inbox button and updates after handling a request
