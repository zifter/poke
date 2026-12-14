## ADDED Requirements

### Requirement: Choosing a binder when cards are added

When the user has at least one binder, adding cards to the collection from the card dialog or from a scan SHALL ask
where to put them, offline, with the suggested place on top and preselected, then the other places that fit, then
"Without binder". The suggestion SHALL be a set binder of the card's set, otherwise the free Pokédex pocket of its
species, otherwise a free white-binder entry, otherwise "Without binder".

#### Scenario: One card with a set binder

- **WHEN** the user taps "I have it" on a card of a set that has a set binder
- **THEN** a sheet opens with that set binder first, marked "Suggested", selected and focused
- **AND** a tap on "Add" adds the card into that binder


#### Scenario: A taken Pokédex pocket

- **WHEN** the species pocket in the Pokédex binder already holds another card
- **THEN** the Pokédex binder is offered with the card it would replace, and it is not suggested

#### Scenario: Cancel

- **WHEN** the user closes the sheet or taps Cancel
- **THEN** nothing is added

#### Scenario: A scan of several cards

- **WHEN** the user adds several checked cards from a photo or list scan
- **THEN** one sheet opens for the batch with "As suggested" first and selected, showing how many cards go to each place
- **AND** it offers "All into" each set or free binder, "All without binder" and "Choose for each card"
- **AND** a tap selects one of these options and "Add N cards" adds the batch that way
- **AND** two cards of one species do not both get the same Pokédex pocket suggested

#### Scenario: Choosing for each card

- **WHEN** the user selects "Choose for each card"
- **THEN** a binder picker per card appears, preset to each card's suggestion
- **AND** "Add N cards" adds every card into the place picked for it

#### Scenario: No binders

- **WHEN** the user has no binders, or every card being added already sits in a binder
- **THEN** the cards are added at once without a sheet

### Requirement: Selecting a place, then Add

The places in the binder sheet SHALL be a single-choice list with the suggestion preselected: a tap on a place SHALL
only select it (highlighted, with a check), and the primary "Add" button SHALL commit the selected place. The bottom
bar SHALL have Cancel on the left and "Add" on the right.

#### Scenario: A tap selects, Add commits

- **WHEN** the user taps another place in the sheet
- **THEN** that place becomes selected and nothing is added yet
- **AND** a tap on "Add" adds the card into the selected place

#### Scenario: Several cards

- **WHEN** the sheet is for several cards
- **THEN** "As suggested", "All into <binder>", "All without binder" and "Choose for each card" are selected the same way
- **AND** "Add N cards" commits the selected option
