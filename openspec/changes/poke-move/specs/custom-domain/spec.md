## ADDED Requirements

### Requirement: One primary address and moving from the old one

The app's primary address SHALL be `poke.zifter.dev`, the name — "Poke Collection" (short "Poke"). The old address `cards.zifter.dev` SHALL
redirect to the primary one with the same path and parameters and SHALL NOT leave a guest without their local collection.
`canonical`, `hreflang`, `sitemap` and new "Share" links SHALL point only to `poke.zifter.dev`.

#### Scenario: A new user

- **WHEN** a person opens `poke.zifter.dev` and signs in with Google
- **THEN** sign-in returns them to `poke.zifter.dev`, and the collection loads from Drive

#### Scenario: A new visitor on the old address

- **WHEN** a person without data on the device opens `cards.zifter.dev/?ref=x`
- **THEN** they end up on `poke.zifter.dev/?ref=x`

#### Scenario: A guest with a collection on the old address

- **WHEN** a guest with a collection opens `cards.zifter.dev` and taps "Move collection"
- **THEN** the collection, wishlist, binders, incoming, log and settings appear on `poke.zifter.dev`, rows
  that are newer there are not overwritten, and the app goes to the new address only after all rows are confirmed

#### Scenario: Moving failed

- **WHEN** the new address is unavailable or did not confirm all rows
- **THEN** the app stays on the old address with the data and says the user can try again

#### Scenario: Google sign-in on the old address

- **WHEN** a user with Google sign-in and unsent edits taps "Go to the new address"
- **THEN** the edits are sent to Drive; if not sent, the app stays on the old address

#### Scenario: An old link

- **WHEN** a recipient opens a `cards.zifter.dev/shared#…` link issued before the release
- **THEN** they land on `poke.zifter.dev/shared#…`, and the selection opens

#### Scenario: A new link

- **WHEN** the user copies a link to a selection
- **THEN** the link starts with `https://poke.zifter.dev/shared`
