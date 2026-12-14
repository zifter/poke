## ADDED Requirements

### Requirement: Choosing a binder when cards are added

When the user has at least one binder, adding cards to the collection from the card dialog or from a scan SHALL ask
where to put them, offline, with the suggested place on top and preselected, then the other places that fit, then
"Without binder". The suggestion SHALL be a set binder of the card's set, otherwise the free Pokédex pocket of its
species, otherwise a free white-binder entry, otherwise "Without binder".

#### Scenario: One card with a set binder

- **WHEN** the user taps "I have it" on a card of a set that has a set binder
- **THEN** a sheet opens with that set binder first, marked "Suggested" and focused
- **AND** one tap on it adds the card into that binder

#### Scenario: A taken Pokédex pocket

- **WHEN** the species pocket in the Pokédex binder already holds another card
- **THEN** the Pokédex binder is offered with the card it would replace, and it is not suggested

#### Scenario: Cancel

- **WHEN** the user closes the sheet or taps Cancel
- **THEN** nothing is added

#### Scenario: A scan of several cards

- **WHEN** the user adds several checked cards from a photo or list scan
- **THEN** one sheet opens for the batch with "As suggested" first, showing how many cards go to each place
- **AND** it offers "All into" each set or free binder, "All without binder" and "Choose for each card"
- **AND** two cards of one species do not both get the same Pokédex pocket suggested

#### Scenario: No binders

- **WHEN** the user has no binders, or every card being added already sits in a binder
- **THEN** the cards are added at once without a sheet
