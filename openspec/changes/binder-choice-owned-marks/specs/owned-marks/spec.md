## ADDED Requirements

### Requirement: Owned cards are marked wherever a card is shown

Search results, scan results, the set view, the Pokédex lists, the binder viewer and the card dialog SHALL mark an
owned card with a check badge and its count, distinct from a missing card, in the light and the dark theme.

#### Scenario: Search results

- **WHEN** a search shows owned and missing cards
- **THEN** owned tiles carry a check badge with the count from two copies and an "✓ Owned · N" line
- **AND** missing tiles have no badge, a dimmed image and "Missing"

#### Scenario: Binder viewer

- **WHEN** the user opens a binder
- **THEN** cards in pockets carry the check badge with their count
- **AND** an empty pocket whose card or species is owned elsewhere shows an outlined check and "owned"

#### Scenario: Card dialog

- **WHEN** the user opens a card
- **THEN** the dialog shows "✓ Owned · N" for an owned card and "Missing" otherwise
