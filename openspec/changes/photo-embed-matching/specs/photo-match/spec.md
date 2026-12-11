## ADDED Requirements

### Requirement: A color descriptor complements the artwork hash

When the descriptor index is available, the app SHALL also compare a found card with the catalog
by the color descriptor of the top part of the rectified card, on the phone, offline and without external libraries.
The final distance SHALL be expressed on the hash distance scale so that confidence thresholds do not change.

#### Scenario: An energy with a smooth image

- **WHEN** the photo shows a basic energy or a full art card with glare, and the artwork hash confuses it with another card
- **THEN** the card's color is taken into account, and a card with the same color scheme ranks higher

#### Scenario: No descriptor index

- **WHEN** `embed.json` did not load or was built for another card list
- **THEN** recognition works only by the artwork hash, as before, without an error

### Requirement: A confident hash is not overridden by the descriptor

A confident answer by the artwork hash (a margin over the second card of at least a threshold with a distance of at most a threshold)
SHALL NOT change under the descriptor's influence. An uncertain frame SHALL be chosen and adjusted
by the final distance.

#### Scenario: A confident hash

- **WHEN** the artwork hash confidently points to a card
- **THEN** the answer and distance are the same as without the descriptor

#### Scenario: A frame along the toploader edge

- **WHEN** the hash is not confident because the frame was taken along the toploader edge or half of the card
- **THEN** among the frame variants, the one closer to the catalog by the final distance is chosen and adjusted

### Requirement: Recognition benchmark

Changes to local recognition SHALL be compared with the baseline on the `tools/recog_bench.py` benchmark.
Test split cards and all reprints of their artwork SHALL NOT be used for training
or parameter tuning. Parameters SHALL be tuned on the validation split.

#### Scenario: A new descriptor version

- **WHEN** a developer retrains the descriptor or changes matching
- **THEN** `make bench` prints metrics per distortion type and the difference from `baseline.json`
- **AND** test cards did not get into training
