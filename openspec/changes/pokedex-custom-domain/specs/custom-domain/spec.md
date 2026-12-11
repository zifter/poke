## Purpose

Open the app on the owner's domain while keeping access to the previously installed PWA.

## ADDED Requirements

### Requirement: Two PWA addresses

The Cloudflare Worker SHALL serve the owner's primary subdomain and the old address. OAuth SHALL accept only explicitly configured redirect URIs that match where sign-in started.

#### Scenario: Sign-in from the new address

- **WHEN** the user signs in to the same Google account from the new address online
- **THEN** the PWA gets access to the existing personal spreadsheet

#### Scenario: The old installation offline

- **WHEN** a phone with an old installed PWA opens the old address offline
- **THEN** the saved collection and catalog are available at the old address, and local edits stay until a sync

#### Scenario: A foreign redirect URI

- **WHEN** OAuth returns to an address different from the one where authorization started
- **THEN** sign-in is rejected
