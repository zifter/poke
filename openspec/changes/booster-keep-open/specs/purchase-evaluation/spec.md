## ADDED Requirements

### Requirement: Expanded blocks survive a recount

The booster comparison screen SHALL keep the "Which species" and "How it was calculated" blocks the user expanded
expanded when the result is recomputed after a sync or an edit.

#### Scenario: Sync with an expanded block

- **WHEN** the user expanded "Which species" and a sync finished
- **THEN** the block stays expanded and shows the same cards

#### Scenario: The user collapsed a block

- **WHEN** the user collapsed a block and then the result was recomputed
- **THEN** the block stays collapsed
