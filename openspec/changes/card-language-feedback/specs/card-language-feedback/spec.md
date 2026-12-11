## ADDED Requirements

### Requirement: Card language question

The app SHALL let the user send an answer to "What language are your cards in?" (several languages) and optional text
without a name or email. A repeat answer from the same device SHALL replace the previous one.

#### Scenario: Answer

- **WHEN** the user checks French and English and submits the form
- **THEN** the answer is saved; next time the form opens, these languages are checked

#### Scenario: Empty form

- **WHEN** the user submits the form without languages or text
- **THEN** the app asks to check a language or write text and sends nothing

### Requirement: Counting answers

The server SHALL provide a public summary: the number of answers, the share of "not only English" and a breakdown by card language and interface
language, without free text. Texts SHALL be available only with a secret token.

#### Scenario: Deciding on print support

- **WHEN** the owner runs `tools/feedback_report.py`
- **THEN** they see a summary per interface language and a mark where the plan threshold is exceeded
