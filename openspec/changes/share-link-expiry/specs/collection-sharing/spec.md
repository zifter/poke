## ADDED Requirements

### Requirement: Optional link expiry

When creating a link, the owner SHALL be able to choose an expiry of never, 7, 30 or 90 days, with never as the default.
Links created before this requirement SHALL never expire. The server SHALL reject any other value. After the expiry, the
link SHALL answer like a revoked one to viewers and trade requests, including from the edge cache, and SHALL stay in
the owner's list marked as expired.

#### Scenario: A link that has expired

- **WHEN** a recipient opens a link whose 7-day expiry has passed
- **THEN** the recipient sees "This link no longer works", and the owner's list shows the link as expired

#### Scenario: An existing link

- **WHEN** an account created links before expiry existed
- **THEN** those links keep working with no expiry

### Requirement: One-step reissue

The owner SHALL be able to reissue a link. Reissue SHALL create a new link with the same name, cards and lifetime (counted
from now) and revoke the old one in the same request.

#### Scenario: Reissuing a leaked link

- **WHEN** the owner confirms "Reissue" on a link
- **THEN** the old link stops working at once and the panel offers the new link to copy or send
