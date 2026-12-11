## ADDED Requirements

### Requirement: The card frame is refined by edges before matching

The app SHALL refine a card frame found in a photo by the card edges on the full-resolution photo (each side is
a line through the points of maximum color difference) before matching the artwork, color and number strip with the catalog.
Refinement SHALL run on the phone offline and without external libraries. If a side's edge is not found confidently,
the side SHALL stay as it was; if refinement moves a corner more than 3% of the card width, the frame SHALL NOT change.

#### Scenario: The detector missed a corner by a couple of pixels

- **WHEN** the detector frame is offset from the card edge by about 1% of the width
- **THEN** the refined frame matches the card edge to within fractions of a percent
- **AND** the number strip is matched using the refined frame

#### Scenario: The edge is not visible

- **WHEN** the card edge blends into the background or is covered
- **THEN** the frame stays as the detector found it, and recognition works as before
