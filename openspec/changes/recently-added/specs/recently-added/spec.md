## ADDED Requirements

### Requirement: The latest addition

The app SHALL show how many cards the latest addition session brought, separating new cards (no copies in the collection right
before the session) from extra copies, on the home page and on the "Recently added" screen, without a network and without an
expand step. A session SHALL be a series of collection changes with pauses of at most 4 hours.

#### Scenario: A purchase

- **WHEN** the user adds 2 copies of a card they did not have and 1 copy of a card they had
- **THEN** the latest addition shows 3 cards: 1 new and 2 extra copies

#### Scenario: A correction

- **WHEN** the user adds a card and removes it within the same session
- **THEN** the card is not counted

### Requirement: History of additions

The screen SHALL list all sessions, newest first, with the time, the number of cards, new and extra copies and, unless prices are
hidden, the value at today's prices. Opening a session SHALL show its cards.

#### Scenario: Opening an earlier session

- **WHEN** the user taps a session in the history
- **THEN** its cards are listed as new cards and extra copies, and Back returns to the overview

### Requirement: Collections from older versions

Cards without a known addition date SHALL count as owned earlier: they SHALL NOT form a session, and more copies of them SHALL be
extra copies.

#### Scenario: An undated card

- **WHEN** the collection has a card with no `added_at` and no log entries and the user adds one more copy
- **THEN** the latest addition shows 1 extra copy and 0 new cards
