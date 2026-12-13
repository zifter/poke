## ADDED Requirements

### Requirement: Neutral names in the app interface

The app interface SHALL NOT name the brand dex or describe the app as a Pokémon tracker. The living dex tab, its
sections, the dex binder kind and labels SHALL be called "Dex" (ru «Декс») in all nine languages. The guest promo line
and the PWA manifest description SHALL use neutral wording. Landing pages, the rights page, SEO/meta/og tags, the legal
disclaimer and card-game terms SHALL stay unchanged.

#### Scenario: The Dex tab
- **WHEN** a user opens the app in any language
- **THEN** the center tab and the screen title say "Dex" (ru «Декс»), and no interface string outside the landing and rights pages names the brand dex

#### Scenario: Guest promo on a shared collection
- **WHEN** a guest opens someone else's shared collection
- **THEN** the promo line calls Poke a free card collection tracker without naming the brand

#### Scenario: Card-game terms stay
- **WHEN** the user filters the dex sections or reads "Basics"
- **THEN** the "Pokémon" card category, Pokémon Tool, Pokémon ex and Poké Ball keep their names

### Requirement: Species links keep working

A species link SHALL use `#dex-N`; an old `#pokemon-N` link SHALL open the same species search.

#### Scenario: An old link
- **WHEN** the app opens with `#pokemon-25` or `#dex-25`
- **THEN** it opens the search for species #25 and removes the hash from the URL

### Requirement: The sheet menu

The Apps Script sheet menu SHALL be named "Poke", and the Settings token hint SHALL name that menu.

#### Scenario: Finding the token
- **WHEN** the owner reads the token hint in Settings
- **THEN** it points to the "Poke" sheet menu, which exists after the script update
