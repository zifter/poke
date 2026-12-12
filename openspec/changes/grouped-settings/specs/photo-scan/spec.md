## ADDED Requirements

### Requirement: Explicit training consent

Training uploads SHALL require an explicitly enabled device preference. The earlier implicit default in photo-training-set no longer applies.

#### Scenario: No recorded choice

- **WHEN** a collector adds a card online without a recorded preference
- **THEN** training is unchecked and no training photo is uploaded

#### Scenario: Existing explicit preference

- **WHEN** a device already stores a boolean training choice
- **THEN** the app retains it and online uploads still require confirmation of the addition and an authorized sync token

#### Scenario: Offline consent

- **WHEN** the collector enables training offline and adds a card
- **THEN** the setting persists immediately and the photo is neither queued nor uploaded
