## ADDED Requirements

### Requirement: Every binder in the binder sheet

The "Where to put it?" sheet SHALL list every live binder of the user, for one card and for a batch, with the
suggested place first and preselected and the other binders below it in a scrollable list, without an expand step.

#### Scenario: A theme card whose white-binder entry is taken

- **WHEN** the user adds a basic energy whose theme entry in the white binder already holds a card
- **THEN** the sheet lists "Without binder" (suggested) and every binder, including the Pokédex binders and the white binder
- **AND** the white binder says "Slot taken — will be added as an extra copy"
- **AND** a Pokédex binder says "No slot for this card — goes at the end"

#### Scenario: A batch

- **WHEN** the user adds several cards
- **THEN** "All into <binder>" is offered for every binder, and every binder is in the per-card pickers

### Requirement: Extra copies in a Pokédex binder

A card SHALL be addable to a Pokédex binder even when its species pocket is taken, as an extra copy behind the card in
that pocket, without moving the card in the pocket. Extra copies SHALL be shown in the pocket's copy count, located as
"<binder>, p. N, pocket M · extra copy", kept through sync and export, and never lost or shown twice.

#### Scenario: A taken pocket

- **WHEN** the user adds a card whose species pocket in the Pokédex binder holds another card
- **THEN** the sheet offers the Pokédex binder with "Slot taken — will be added as an extra copy" and, separately, the pocket with "replaces <card>"
- **AND** choosing the extra copy keeps the card in the pocket and counts both in the pocket's badge

#### Scenario: The front card leaves

- **WHEN** the card in a pocket is removed or moved while an extra copy of that species is behind it
- **THEN** the extra copy is shown in the pocket

#### Scenario: Older app versions

- **WHEN** an older app version syncs a collection with extra copies
- **THEN** the rows keep their binder and nothing is lost
