## ADDED Requirements

### Requirement: Price history files

Each market price refresh SHALL add one dated point per card to a history file of its set in R2: Cardmarket (trend, or the 30-day average
without a trend) and its reverse in euro cents, TCGplayer market and its reverse in dollar cents. Points older than 92 days SHALL be dropped.
Only values received in this refresh SHALL be written. A repeat on the same date SHALL replace the point.

#### Scenario: A marketplace did not answer

- **WHEN** a refresh gets no TCGplayer price for a card
- **THEN** the catalog keeps the previous price and the history has no TCGplayer value on that date

#### Scenario: The stored file cannot be read

- **WHEN** the Worker answers with an error other than "not found"
- **THEN** the stored file is not overwritten and the set is retried

### Requirement: Public history endpoint

`GET /api/price-history/<set_id>` SHALL return the file to anyone, without a token, through the data center cache. Writing SHALL require the
catalog push token, a known length up to 2 MB and a matching SHA-256. A file not refreshed for 92 days SHALL NOT be served.

#### Scenario: A guest

- **WHEN** a visitor without an account requests an existing set
- **THEN** the file is returned

### Requirement: Price chart in the card dialog

The card dialog SHALL show the price line of the chosen printing for the last 3 months to every user, without an expand step: the last price, the
change since the first point, the dates and the price range. Any point SHALL be readable by touch and keyboard. A line SHALL use one marketplace.
In the "no prices" mode the chart SHALL NOT be shown or requested.

#### Scenario: Offline

- **WHEN** the set's history was loaded before and there is no network
- **THEN** the chart is drawn from IndexedDB, marked as saved if it is due for a refresh

#### Scenario: Not enough points

- **WHEN** a card has one point or none
- **THEN** the dialog shows that price or says there is no history yet

### Requirement: Collection value over time

The home page SHALL show the value of the current cards at the prices of the last 3 months once there are at least two points, and SHALL
state how many copies have no price history.

#### Scenario: A gap in one card

- **WHEN** a card has no price on some date
- **THEN** its previous price is used, so the total does not drop
