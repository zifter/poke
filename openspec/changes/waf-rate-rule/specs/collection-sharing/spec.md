## ADDED Requirements

### Requirement: The WAF rate rule does not hit a shared IP

The WAF Rate limiting rule SHALL count only uncacheable `/api` requests of the service hosts and SHALL block an IP
no sooner than after 200 such requests in 10 s. Cacheable reads of the catalog, price ranks, config and `/api/health`
SHALL NOT be counted.

#### Scenario: A class opens the app behind one IP

- **WHEN** 30 people behind one address start the app at the same time
- **THEN** catalog and config requests are not counted, and the rest stay below the threshold

#### Scenario: A script floods trade requests

- **WHEN** more than 200 `/api/shared/…` requests in 10 s come from one IP
- **THEN** Cloudflare answers 429 for 10 s without invoking the Worker
