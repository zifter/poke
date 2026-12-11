## MODIFIED Requirements

### Requirement: Card language question

The app SHALL let the user send a text answer without a name or email; the dialog has no card language question.
A repeat answer from the same device SHALL replace the previous one. The server SHALL still accept answers with card
languages from clients of previous versions.

#### Scenario: Answer

- **WHEN** the user writes text and submits the form
- **THEN** the answer is saved without card languages

#### Scenario: Empty form

- **WHEN** the user submits the form without text
- **THEN** the app asks to write a few words and sends nothing

#### Scenario: Client with an old SW

- **WHEN** an answer of the previous format with card languages arrives
- **THEN** the server accepts it and counts the languages in the summary
