## ADDED Requirements

### Requirement: The only entry to the Worker is the service addresses

The Worker SHALL answer only on the service addresses (`poke.zifter.dev`, `cards.zifter.dev`); the `*.workers.dev` address and
preview addresses SHALL be disabled so that the zone's WAF rule applies to all requests.

#### Scenario: A request to the old workers.dev address

- **WHEN** a client calls `https://pokedex.pokemon-collection.workers.dev/api/health`
- **THEN** the Worker is not invoked

### Requirement: A shared Worker limit per IPv4 or IPv6 /64

Every request that invokes the Worker SHALL be counted by a shared limit of 240 per minute keyed by "the whole IPv4 or the IPv6
/64 network"; beyond the limit the response SHALL be 429 with `Retry-After`. Receiving the catalog snapshot from Apps Script SHALL NOT be counted.
Separate per-path limits SHALL use the same key. Offline the client works from IndexedDB and the limit does not apply.

#### Scenario: An IPv6 client changes addresses within a /64

- **WHEN** requests come from different addresses of one /64 network
- **THEN** they are counted as one client

### Requirement: The WAF rule counts all uncached entry points

The WAF rule SHALL block an IP for 10 s after 50 requests in 10 s to `/api/*` of the service addresses, except
`/api/catalog` and `/api/price-ranks`. `/img/` requests SHALL NOT be counted by the rule: they are limited by `IMG_LIMIT` in the Worker.

#### Scenario: One person's normal use

- **WHEN** a guest opens the app for the first time, syncs Drive, scans a binder or views `/shared`
- **THEN** the number of counted requests per 10 s stays in single digits, below the threshold

### Requirement: Public config and summary from the data center cache

`/api/config` and `/api/feedback/stats` SHALL be served from the data center Cache API for up to 5 minutes.

#### Scenario: A stream of summary requests

- **WHEN** many `/api/feedback/stats` requests arrive
- **THEN** the Durable Object is read at most once every 5 minutes per data center
