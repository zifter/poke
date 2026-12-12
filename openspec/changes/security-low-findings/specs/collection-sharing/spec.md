## ADDED Requirements

### Requirement: Security headers on Worker responses

Every response the Worker builds itself SHALL carry `X-Content-Type-Options: nosniff` and HSTS with `includeSubDomains`;
API responses SHALL carry CSP `default-src 'none'; frame-ancestors 'none'`; mirror images SHALL carry CSP with `sandbox`.

#### Scenario: An SVG in the mirror

- **WHEN** the bucket holds an object typed `image/svg+xml` and it is opened by direct navigation
- **THEN** it is served as an image by its extension, with `nosniff` and CSP `sandbox`, and no script runs

### Requirement: Per-account size is limited

A Drive account SHALL have at most 50 links and at most 5000 cards per link; handled trade requests SHALL be kept no
longer than 90 days and no more than 2000 rows in total. Offline, creating a link is unavailable as before.

#### Scenario: The 51st link

- **WHEN** an account already has 50 links and creates another one
- **THEN** the answer is `share-limit` and the app shows a clear message

### Requirement: A revoked link is not served from the cache

Before serving a response from the edge cache the Worker SHALL check that the link is not revoked (a revoke marker for a
direct link, the route for a short code).

#### Scenario: Viewing right after revocation

- **WHEN** the owner revoked a link while its response is still in the colo cache
- **THEN** the recipient gets 404 and the cache entry is evicted
