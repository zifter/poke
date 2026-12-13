## ADDED Requirements

### Requirement: The user's Drive spreadsheet is named "Poke Collection"

The Worker SHALL create the user's collection spreadsheet as "Poke Collection" and SHALL find it only by its
`appProperties` marker, never by name. A marker-found spreadsheet whose name is exactly "Pokémon Collection" SHALL be renamed
once to "Poke Collection"; any other name SHALL be kept. A failed rename SHALL NOT fail sync.

#### Scenario: A new sheet

- **WHEN** a signed-in user connects Drive and no marked spreadsheet exists
- **THEN** the Worker creates one named "Poke Collection" with the marker

#### Scenario: An old default-named sheet

- **WHEN** sync finds the marked spreadsheet named "Pokémon Collection"
- **THEN** the Worker renames it to "Poke Collection" with one Drive files.update and does not check it again

#### Scenario: A sheet the user renamed

- **WHEN** the marked spreadsheet has any other name
- **THEN** the Worker leaves the name unchanged and syncs as usual

#### Scenario: Drive refuses the rename

- **WHEN** reading the name or the rename fails
- **THEN** sync still succeeds; a transient failure is retried on a later sync
