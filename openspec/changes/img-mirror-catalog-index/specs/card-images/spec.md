## ADDED Requirements

### Requirement: The mirror pulls only images from the catalog index

If the bucket has a catalog image index, the mirror SHALL call the source only for a card image whose URL stem
is in the index (any size), or for the logo and symbol of a set that has cards in the index.
Other URLs SHALL get 404 without a source request and without writing to the bucket. Offline the mirror is not involved:
images come from the service worker cache.

#### Scenario: A catalog card image in a large size

- **WHEN** the index contains `images.scrydex.com/pokemon/mep-79`, `/img/images.scrydex.com/pokemon/mep-79/large` is requested and is not in the bucket
- **THEN** the mirror downloads it from the source, stores and serves it

#### Scenario: A made-up number

- **WHEN** `/img/images.scrydex.com/pokemon/<random>-<random>/large` is requested
- **THEN** the response is 404; there is no source request and no bucket write

#### Scenario: No index yet

- **WHEN** Apps Script is not updated yet and there is no index in the bucket
- **THEN** the mirror works with the old URL pattern and filters placeholders of all sizes

### Requirement: Placeholders and foreign types are not stored

The mirror SHALL NOT store a source response if its MD5 matches a placeholder of any size or its type is not
`image/png`, `image/jpeg`, `image/webp`. Such a refusal SHALL be remembered in the data center cache for an hour.

#### Scenario: A large-size placeholder

- **WHEN** the source answers with the `large` placeholder
- **THEN** the response is 404, nothing is written to the bucket, and a repeat within an hour does not go to the source

### Requirement: Mirror rate limit

`/img/` requests SHALL be limited to 120 per minute from one IPv4 or IPv6 /64 network; beyond that — a 429 response.

#### Scenario: A script enumerates URLs

- **WHEN** more than 120 `/img/` requests per minute come from one address
- **THEN** the extra ones get 429, and a regular user's service worker takes the image from the source on 429
