## ADDED Requirements

### Requirement: "Basics" section

The app SHALL have a "Basics" section opened by a header button next to settings
(not a bottom navigation tab). The section SHALL explain in Russian holo (the artwork shines),
reverse (everything shines except the artwork) and promo (PROMO mark or black star, codes
SWSH015, SVP 001, PR-SV, stamps), each entry with an example of a real card.
Where the image does not show the difference (a reverse looks like a regular card in the catalog),
the caption SHALL say so honestly.

#### Scenario: Open "Basics" offline

- **WHEN** an offline user taps "Basics" in the header
- **THEN** the section opens with all its text; example images are shown from the image cache if they were loaded before
- **AND** an image that was not loaded does not break the section: the caption and the card placeholder remain

#### Scenario: Open "Basics" online

- **WHEN** an online user opens "Basics"
- **THEN** example images load and are saved to the image cache for offline viewing

### Requirement: Rarities in "Basics"

The section SHALL explain the symbols ● Common, ◆ Uncommon, ★ Rare, modern rarities
(Holo Rare, Double Rare, Ultra Rare, Illustration Rare, Special Illustration Rare, Hyper Rare,
ACE SPEC, Shiny Rare) and old ones (Rare Holo V/VMAX, Secret Rare, Rainbow Rare). Each entry
SHALL say how to spot it on the card, the catalog `rarity` value and an example with an image.

#### Scenario: Find out what a gold card means

- **WHEN** the user opens "Basics" and scrolls through rarities
- **THEN** they see the Hyper Rare entry with the gold symbol, the `Hyper Rare` value and an example gold card

### Requirement: Card examples in "Basics"

Tapping an example SHALL open the card dialog if the card is in the local catalog;
otherwise the full-screen viewer of its image SHALL open. Closing a card dialog
opened from "Basics" SHALL return to the "Basics" section.

#### Scenario: Example is in the catalog

- **WHEN** the user taps the `sv3pt5-6` example and the card is in the local catalog
- **THEN** the card dialog opens with the price and the "I have it" button

#### Scenario: Catalog not loaded yet

- **WHEN** the catalog is empty and the user taps an example
- **THEN** the full-screen example image opens without an error

### Requirement: Links from the card dialog

The card dialog SHALL show, next to the rarity and the variant picker, a small unobtrusive
"?" link leading to the matching "Basics" entry. For a rarity without its own entry
the link SHALL lead to the general rarities section.

#### Scenario: What Illustration Rare means

- **WHEN** in the card dialog of a card with `Illustration Rare` rarity the user taps "?"
- **THEN** "Basics" opens scrolled to the Illustration Rare entry
