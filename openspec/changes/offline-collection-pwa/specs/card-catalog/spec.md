## Purpose

Keep in the owner's spreadsheet the whole database of English Pokémon TCG cards with approximate prices
and price history, filling and updating it automatically.

## ADDED Requirements

### Requirement: The whole card database in the spreadsheet

The spreadsheet SHALL contain all English sets and cards from the open pokemontcg.io dump:
for a card — identifier, name, set (name, series, printed code), number, rarity,
card type, species numbers, image link. New sets SHALL be added automatically
at least once a week; existing rows are not duplicated.

#### Scenario: A new set is out

- **WHEN** a new set appears in the dump
- **THEN** within a week its set and cards appear in the `Sets` and `Catalog` sheets
- **AND** after a sync they are available on the phone offline

### Requirement: Approximate prices every 30 days

The spreadsheet SHALL store approximate prices for each card: Cardmarket (trend, avg30, low,
reverse holo trend) in euros and TCGplayer (market, reverse) in dollars, with the source price date.
Prices SHALL be refreshed neither more nor less often than once every 30 days; if the source is unavailable,
the refresh continues later without losing what was already collected.

#### Scenario: The price source is temporarily unavailable

- **WHEN** during a price refresh the source returns errors for some sets
- **THEN** those sets are retried later, and the other prices are kept

### Requirement: Price history

Each price refresh SHALL append a snapshot to the `Prices` sheet (date, card, Cardmarket trend
and avg30, TCGplayer market). The app SHALL show a card's price history when online,
and offline — the last loaded history of this card, if there was one.

#### Scenario: History offline

- **WHEN** the card's history was opened online before and now there is no network
- **THEN** the app shows the saved history marked "offline"

### Requirement: Working within Google limits

Background filling and refreshing SHALL run in parts that fit within the time limit of one
script run and continue from the next part on the next run.

#### Scenario: A long refresh

- **WHEN** a price refresh does not fit into one run
- **THEN** the next run continues from where the previous one stopped

#### Scenario: Concurrent runs

- **WHEN** setup, a manual import or the hourly trigger starts during another background job
- **THEN** only one run changes the catalog and queues; the others report a busy job
- **AND** running setup again merges previously created `card_id` duplicates, keeping filled prices and a backup of the original catalog in the spreadsheet

### Requirement: Reliable price collection status
Request errors SHALL stay in the queue until a successful response, with no limit on the number of runs. A set SHALL be requested at most once per run after an error. The status SHALL separately show errors and sets for which the source returned no prices. An empty response SHALL NOT erase previously saved prices. A token-protected manual run SHALL continue an unfinished queue.

#### Scenario: The source fails more than four times
- **WHEN** a set request fails in five consecutive runs
- **THEN** the set stays in the queue and the completion date is not updated

#### Scenario: The source does not know the set
- **WHEN** a valid response contains zero cards
- **THEN** the set is marked as having no prices at the source, and old prices are kept

### Requirement: Fallback price sources
When the primary source has no prices, the system SHALL use TCGdex to get Cardmarket EUR and TCGplayer USD. Matching SHALL check the set, name and card number; ambiguous matches SHALL be skipped. The spreadsheet SHALL store the provider, link and price dates; history SHALL contain the snapshot source. The background queue SHALL continue after errors, starting with collection sets. The PWA SHALL show the provider after a sync, including offline.

#### Scenario: The price is missing in pokemontcg.io
- **WHEN** TCGdex returns prices for a matching set, number and name
- **THEN** they are saved to Catalog and Prices and available after a sync

#### Scenario: An ambiguous or wrong card
- **WHEN** the set, name or number does not match unambiguously
- **THEN** the price is not written in place of another card's price

### Requirement: Priority of recent years
The collector SHALL first process sets of the current and two previous calendar years, including cards with stale prices from the primary source. A manual request SHALL allow moving these sets up in the existing queue without losing the rest of the queue.

#### Scenario: Loading recent sets
- **WHEN** a priority load is requested in 2026
- **THEN** the 2024–2026 sets are processed before older ones, and coverage is checked separately for each set

### Requirement: Additional promo catalog
The system SHALL extend the main catalog with all English promo sets of physical cards listed in TCGdex (without Pokémon TCG Pocket), keeping the number, species, prices and provenance. A repeat import SHALL NOT create duplicates; refreshing the main set list SHALL keep the additional sets and their completeness. New cards SHALL be checked weekly; errors SHALL stay in the queue.

#### Scenario: Charmeleon MEP 079
- **WHEN** the user enters MEP 079, MEP079 or gets such a photo result
- **THEN** after a sync Charmeleon from MEP Black Star Promos is identified, including offline

#### Scenario: Spritzee MEP 115 is temporarily missing at the source
- **WHEN** the public TCGdex API skips Spritzee MEP 115
- **THEN** the background import adds the confirmed English promo card with an image
- **AND** after a sync the card is available by the code MEP 115 and for photo matching

#### Scenario: An incomplete old promo set
- **WHEN** in SVP or another existing promo set the source has additional numbers
- **THEN** only missing cards are added; existing identifiers and the collection are kept

#### Scenario: A promo set without cards at the source
- **WHEN** the source has the W Promotional set without cards
- **THEN** the system keeps the set but does not make up cards and does not claim completeness relative to all released promos

### Requirement: Checking the price product identifier
Before saving Cardmarket data from TCGdex, the system SHALL compare the product with other numbers of the same name in the set. A shared idProduct for different numbers, or an impossible check, SHALL exclude Cardmarket from the current estimate; an available TCGplayer price SHALL be kept. The new check SHALL also apply to already loaded fresh sets, without losing the queue.

#### Scenario: Zinnia of different rarities
- **WHEN** Delta Reign numbers 103, 131 and 140 point to one Cardmarket product
- **THEN** their disputed Cardmarket prices are excluded, number 140 is estimated approximately by its own TCGplayer price, and the reason is available in the card dialog
