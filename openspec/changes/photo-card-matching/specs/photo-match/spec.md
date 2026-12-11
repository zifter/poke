## ADDED Requirements

### Requirement: Name check during matching

Matching a recognized card with the catalog SHALL check the read name against the card found
by set code and number with a fuzzy comparison (ignoring diacritics, punctuation, ♀/♂, the suffixes
ex/V/VMAX/VSTAR/GX and the owner prefix, tolerating typos). On a mismatch it SHALL search for the card by name
in the same set, then by number and set size, then by name only. A set code differing
from a known one by one letter SHALL be used as a set hint.

#### Scenario: The number was misread

- **WHEN** Gemini returned `PBL 72 Armarouge`, and `PBL 72` in the catalog is Charcadet
- **THEN** Armarouge `PBL 12` is suggested with the mark "chosen by name, check the number"
- **AND** the card is not checked for adding automatically; Charcadet is available in the list of options

#### Scenario: Typos in the name and code

- **WHEN** Gemini returned `PBI 13 Flabebe`
- **THEN** Flabébé `PBL 13` is found

#### Scenario: The number was not read

- **WHEN** Gemini returned only the name `Pikachu` without a code and number
- **THEN** the review screen shows Pikachu from different sets to choose from; nothing is checked automatically

### Requirement: Image check

Gemini SHALL return the frame of each card (`box_2d`), and the app SHALL compare the perceptual
hash of the artwork window with the catalog image index. A match SHALL confirm the card found
by text; a confident match with another card SHALL replace it with a mark; a clear mismatch
SHALL require a check. Reprints with one artwork SHALL be told apart by name and number.

#### Scenario: The image fixes the number

- **WHEN** one card was found by text, and the image confidently matched another
- **THEN** the card by image is chosen with the mark "by image it is …; by text it was …"

#### Scenario: The image confirms

- **WHEN** the card found by text matched the image
- **THEN** the row is checked for adding and shows "image matched"

#### Scenario: No index or frame

- **WHEN** the image index did not load or Gemini returned no frame
- **THEN** text matching works without the image check

### Requirement: The photo is not stored during the check

Cropping cards from the photo SHALL happen only in the memory of the current recognition operation.

#### Scenario: The check finished or was interrupted

- **WHEN** recognition and the check finished or were interrupted
- **THEN** the photo and crops are not written to IndexedDB, a cache or the spreadsheet and are not queued

### Requirement: Card dialog from review results

The photo and list review screen SHALL open the regular dialog of the currently chosen card on a tap on the thumbnail or name. The dialog SHALL offer the full-screen image viewer when an image is available. Closing the dialog SHALL keep the check marks, variants and quantities in the review list.

#### Scenario: Card dialog after choosing another version

- **WHEN** the user chooses another match and taps its thumbnail
- **THEN** the dialog of the chosen match opens, and its image can be zoomed
- **AND** after closing the dialog the user can continue reviewing the same list
