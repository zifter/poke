## ADDED Requirements

### Requirement: Public launch address

The app SHALL work on `poke.zifter.dev` and on `cards.zifter.dev` at the same time, including Google sign-in and
public links. New "Share" links SHALL be built on `poke.zifter.dev`. Links issued on `cards.zifter.dev`
SHALL keep opening.

#### Scenario: A new user

- **WHEN** a person opens `poke.zifter.dev` and signs in with Google
- **THEN** sign-in returns them to `poke.zifter.dev`, and the collection loads from Drive

#### Scenario: An installed app

- **WHEN** the owner of an installed PWA on `cards.zifter.dev` opens it after the release
- **THEN** the app, the local collection and sign-in work as before

#### Scenario: An old link

- **WHEN** a recipient opens a `cards.zifter.dev/shared#…` link issued before the release
- **THEN** the selection opens

#### Scenario: A new link

- **WHEN** the user copies a link to a selection
- **THEN** the link starts with `https://poke.zifter.dev/shared`
