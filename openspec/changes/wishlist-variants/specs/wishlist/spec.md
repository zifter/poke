## ADDED Requirements

### Requirement: Wish by variant and quantity

A wish SHALL optionally name the wanted variant — any, normal, holo, reverse, or a special finish key listed in the catalog for the
card — and the number of copies needed (1–99). A wish without these fields SHALL mean "any variant, one copy". Setting them SHALL
work offline and be stored on the device first.

#### Scenario: Old wish

- **WHEN** a wish created by a previous version has no variant and no count
- **THEN** it is shown as an ordinary wish and any added copy of the card removes it, as before

#### Scenario: Setting a variant offline

- **WHEN** an offline user opens a wished card and chooses "Reverse · Master Ball" and 2 copies
- **THEN** the wish is saved on the device for sync and the wishlist shows "Wanted: 2 × reverse holo · Master Ball"

### Requirement: Remaining count drops only with matching copies

When copies of a wished card are added, only copies of the wished variant (any variant for a wish without one) SHALL lower the
remaining count. When it reaches zero the wish SHALL be removed. Copies of another variant MUST NOT change the wish.

#### Scenario: Another variant

- **WHEN** a wish asks for 2 reverse copies and the user adds a normal copy
- **THEN** the wish still asks for 2 reverse copies

#### Scenario: Matching copies

- **WHEN** a wish asks for 2 reverse copies and the user adds one reverse copy, then another
- **THEN** after the first the wish asks for 1, after the second the wish is removed

### Requirement: Compatible storage of variant and quantity

The `variant` and `qty` fields SHALL be optional in IndexedDB rows and in the push/pull protocol. The Wishlist sheet SHALL get them
only as columns appended at the end; an existing Drive sheet header without them SHALL be extended in place without touching rows.

#### Scenario: Existing Drive sheet

- **WHEN** a Drive spreadsheet has the old Wishlist header and the user syncs a wish with a variant
- **THEN** the header gains `variant` and `qty` at the end, old rows read as "any variant, 1", and the new values are stored

#### Scenario: Old client

- **WHEN** an app version without these fields edits a wish
- **THEN** sync keeps working and no error is shown
