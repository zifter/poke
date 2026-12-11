## Purpose

Show living dex and set progress and provide lists of missing cards for buying.

## ADDED Requirements

### Requirement: Living dex progress

The app SHALL show how many of the 1025 species are in the collection, overall and for each
of the 9 generations, plus a species grid with the filters "missing", "owned", "owned but not in binder".

#### Scenario: Missing filter

- **WHEN** the user picks Gen 1 and the "missing" filter
- **THEN** only species #0001–#0151 that are not in the collection are shown

### Requirement: Progress by set

For each set the app SHALL show what is collected in the main set (numbers up to the printed
set size) and in total with secret rares, a checklist of the set's cards with collected ones marked, and the approximate
value of the missing cards of the main set.

#### Scenario: A set in progress

- **WHEN** the collection has 40 different cards of the Pitch Black main set out of 84
- **THEN** the set shows 40/84 and the value of the 44 missing cards

#### Scenario: Only a secret card of the set in the collection

- **WHEN** the owner has collected one card with a number above the printed set size
- **THEN** the set is shown among started ones; on the home page and inside the set the main progress is zero, and the extra card is counted separately

#### Scenario: Prices partly known

- **WHEN** some missing cards of the main set have no price
- **THEN** the estimate says for how many missing cards prices are known; if there are no prices at all, the app shows that the value is unknown

### Requirement: Lists for buying

The app SHALL copy to the clipboard a list of missing species (with a generation filter)
and a list of the set's missing cards with prices.

#### Scenario: The set's missing cards list

- **WHEN** the user taps "Missing" in a set
- **THEN** the clipboard gets lines "CODE NUMBER Name — price" for each missing card

### Requirement: Progress offline

All progress SHALL be computed from the local copy and work offline.

#### Scenario: Offline

- **WHEN** there is no network
- **THEN** species and set progress is shown and accounts for unsent edits

### Requirement: Sorting and prices in the set catalog
The set catalog SHALL offer sorting by number and by descending estimated value, compatible with the "All", "Missing", "Owned" filters. Cards without a price SHALL come last when sorting by value. The value SHALL be shown on a separate small line, not truncated by the number; USD conversion SHALL be marked "≈". The "Owned / Missing / In binder" captions under tiles SHALL be absent; the green ownership border SHALL stay.

#### Scenario: Expensive missing cards
- **WHEN** the user chooses "Missing" and "Most expensive first"
- **THEN** missing cards are shown by descending estimate, cards without a price are at the end, and exactly the chosen card opens
