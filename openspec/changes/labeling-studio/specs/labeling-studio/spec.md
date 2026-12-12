## ADDED Requirements

### Requirement: Private labeling storage

Recognition test photos and their labels SHALL be stored only in the private `poke-labels` bucket, separate from user
and production data, never served publicly and never committed to git. Every request to the labels API SHALL require
the owner: a signed-in Google account listed in `LABELS_OWNERS` (by account id or verified email) with a live session, or the `LABELS_TOKEN` bearer token.

#### Scenario: Someone else asks

- **WHEN** a request to `/api/labels/*` has no owner session or token, a wrong token, or a Google account not in the list
- **THEN** the Worker answers 401 without listing or returning anything

#### Scenario: A signed-out owner session

- **WHEN** the owner signed out in the app and the old cookie is replayed
- **THEN** the account's session check fails and the Worker answers 401

#### Scenario: A cross-site write

- **WHEN** a browser write with the owner's cookie comes from another origin
- **THEN** the Worker answers 403

### Requirement: Metadata is stripped on upload

An uploaded photo SHALL be stored without its metadata (EXIF including the location, XMP, IPTC, comments, embedded side
images); only the orientation SHALL stay. The CLI SHALL strip the same way before sending.

#### Scenario: A phone photo with GPS

- **WHEN** the owner uploads a JPEG whose EXIF has a GPS position
- **THEN** the stored photo has no GPS, XMP or comment, and displays with the same orientation

### Requirement: Labels are versioned

Saving a label SHALL require the version the client started from, and every saved version SHALL be kept.

#### Scenario: Two devices edit one photo

- **WHEN** a label was saved on another device after this one loaded it
- **THEN** the save is refused with the newer version, and the owner chooses to overwrite or load it

#### Scenario: A mistake is undone

- **WHEN** the owner opens the versions of a photo and restores an older one
- **THEN** it becomes the current label as a new version; the later versions stay in history

### Requirement: Pre-labeling with the app's pipeline

The studio SHALL pre-label photos with the same local recognition the app uses (detector and image index, on the
1600 px copy) and store each frame with the phone's top 5 candidates and distances.

#### Scenario: New photos

- **WHEN** the owner uploads photos
- **THEN** each is pre-labeled: frames, the top-1 as the card when it would be shown, and the top 5 for review

#### Scenario: Imported hand labels

- **WHEN** a photo already has imported or reviewed pockets
- **THEN** pre-labeling keeps them and only attaches the phone's guesses (or marks the pocket as missed by the detector)

### Requirement: Review

The studio SHALL let the owner, on desktop and phone, see the frames on the photo, compare a frame's crop with the
candidates, set the pocket class (card, back, placeholder, empty, unreadable, partial), pick or search a card, set
glare/angle/sleeve flags, draw, adjust and delete frames, and mark the photo reviewed, with keyboard shortcuts.

#### Scenario: Fast review by keyboard

- **WHEN** the owner presses Enter on a frame
- **THEN** the top guess becomes the card and the next frame is selected

### Requirement: The benchmark reads the studio

`tools/recog_bench.py --source studio` SHALL run on reviewed studio photos only and report per pocket class,
including how many backs, placeholders and empty pockets the phone would show as a card.

#### Scenario: A placeholder shown as a card

- **WHEN** the phone shows a frame as a card on a pocket labeled placeholder
- **THEN** it counts as a false positive of the page and in the placeholder row of the class table
