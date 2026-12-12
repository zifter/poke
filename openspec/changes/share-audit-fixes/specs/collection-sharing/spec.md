## ADDED Requirements

### Requirement: Old links reach Apps Script only for live ids

The Worker SHALL call Apps Script to read an old link or send a trade request on it only when the id is on the Apps Script
list of live link ids. The list SHALL be cached for at most 60 s and refetched at most once every 5 s for an unknown id.
When Apps Script does not provide the list, the Worker SHALL fall back to reading the id directly.

#### Scenario: A random id

- **WHEN** someone requests `/api/shared/legacy/<random uuid>`
- **THEN** the answer is 404 and Apps Script receives no `readShare` call

#### Scenario: A link created a moment ago

- **WHEN** an old link is opened right after it was created and the cached list is older than 5 s
- **THEN** the list is refetched once and the link opens

### Requirement: A revoked old link is not served from the cache

When an old link is revoked, Apps Script SHALL report it to the Worker. Before serving an old link from the edge cache,
the Worker SHALL check its revoke marker and the list of live ids.

#### Scenario: Viewing right after revocation

- **WHEN** the owner revokes an old link while its response is still in a colo cache
- **THEN** the recipient gets 404

### Requirement: The owner knows what a link shows

The share panel SHALL say what a recipient sees: the cards, their quantities and trade requests. It SHALL say what stays
hidden: purchase prices, notes, the wishlist and the email. It SHALL say that "Entire collection" includes cards added later,
that the link works until it is revoked, and that the link title is visible to every recipient.

#### Scenario: Opening the share panel

- **WHEN** the owner opens "Share collection"
- **THEN** the panel shows both notes in the interface language

### Requirement: Links do not carry the account id

New Drive links SHALL be short codes only. An old direct link SHALL keep working, with the account and link id sent in a
request header and never in a URL path. The page SHALL then switch its address to the short code. An account id that does
not belong to the namespace SHALL answer 404.

#### Scenario: Opening an old direct link

- **WHEN** a recipient opens `/shared#d/<account>/<id>` of a live link
- **THEN** the collection opens and the address becomes `/shared#<short code>` without the account id

### Requirement: Only catalog images are shared

A shared card's `image` SHALL be an https URL on a catalog image host (images.pokemontcg.io, images.scrydex.com,
assets.tcgdex.net, tcgplayer-cdn.tcgplayer.com), or else empty.

#### Scenario: A personal URL in the sheet

- **WHEN** the owner put a personal image URL into a card's `image` cell
- **THEN** the link shows that card with an empty `image`
