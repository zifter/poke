## ADDED Requirements

### Requirement: A page for rights holders

The site SHALL have a "For rights holders" page in each interface language. It SHALL state that the project
is unofficial and not affiliated with Nintendo, The Pokémon Company, Creatures and GAME FREAK, SHALL name the sources of card images
and data that the code uses, and SHALL give the address `rights@zifter.dev` for removal requests with a promise
of a quick answer.

#### Scenario: A rights holder looks for a contact

- **WHEN** a person opens a landing page in any language
- **THEN** the footer has a link to the rights holders page in that language with the address `rights@zifter.dev`

#### Scenario: The email arrives

- **WHEN** someone writes to `rights@zifter.dev`
- **THEN** the email is forwarded to the owner's verified address
