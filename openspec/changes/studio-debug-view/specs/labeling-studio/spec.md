## ADDED Requirements

### Requirement: Step-by-step view of a local parse

The studio SHALL show how the app's local pipeline parsed a photo, using the same pipeline code with a trace that the
app never enables: photo-level layers (working copy, edges, lines, candidate quads by fate, the sideways pass, final
frames) and, for a selected pocket, every matching step with the pipeline's thresholds and a plain-language decision.

#### Scenario: The trace does not change the answer

- **WHEN** a photo is parsed with and without a trace
- **THEN** the detections, the matched frames and their candidates are the same

#### Scenario: A dropped insert is explained

- **WHEN** the owner selects a pocket whose frame matching dropped as a printed insert
- **THEN** the studio shows the frame, its white and color measures against the insert thresholds and the reason it was dropped

#### Scenario: The app does not pay for the view

- **WHEN** the app parses a photo
- **THEN** no trace is passed and nothing extra is computed or kept

### Requirement: Owner notes reach recognition work

A note per photo and per pocket SHALL be saved with the label (each save a new version), exported by `tools/labels.py
pull` and shown by `tools/recog_bench.py`.

#### Scenario: A pocket note in the bench report

- **WHEN** a reviewed photo has a pocket note and the bench runs on pulled studio labels
- **THEN** the report lists the note with its photo and pocket, and next to that pocket's wrong answer

### Requirement: Turned view and large comparison

The studio SHALL turn the photo view by quarter turns, following the sideways pass by default and the owner's saved
choice otherwise, while stored boxes stay in the photo's own coordinates; it SHALL show the selected pocket rectified
and upright next to a catalog candidate at the same size.

#### Scenario: A sideways shot opens upright

- **WHEN** most frames of a photo came from the sideways pass
- **THEN** the studio opens it turned so the cards are upright, and a frame drawn there is stored in photo coordinates
