## ADDED Requirements

### Requirement: Market prices every 3 days

The system SHALL refresh Cardmarket (trend, 30-day average, low, reverse trend, EUR) and TCGplayer (market, reverse, USD) prices of the whole
catalog every 3 days from the open daily exports, by product id. A value missing in an export SHALL keep the previous one with its old date. A failed
refresh SHALL be retried in the next hourly run. This replaces the 30-day period of "Approximate prices every 30 days" and the `Prices`
snapshots of "Price history" for cards with a product id.

#### Scenario: An export is unavailable

- **WHEN** the Cardmarket price guide cannot be downloaded
- **THEN** no price changes and the refresh repeats an hour later

### Requirement: Product ids

The system SHALL match a card to its marketplace products through TCGdex by set, number and name and keep the ids in the `PriceIds` sheet. In a
reprint set that TCGdex numbers in its own way (`cel25c`, `me55c`) the system SHALL match by set and a name found once on both sides. New cards
SHALL be matched at least weekly. A Cardmarket product shared by several cards of a set SHALL NOT price any of them.

#### Scenario: A renumbered reprint set

- **WHEN** a card of `cel25c` is "2 Blastoise" in the catalog and "CC001 Blastoise" in TCGdex, the only card with that name on both sides
- **THEN** it gets the product ids of that TCGdex card
- **AND** two cards of the set with the same name stay without ids

#### Scenario: An ambiguous product

- **WHEN** two cards of one set have the same Cardmarket product id
- **THEN** both have no Cardmarket price, keep the TCGplayer one and are marked as excluded

### Requirement: Cards without a product id

pokemontcg.io SHALL be used only for cards without a product id, every 30 days. It SHALL NOT overwrite a price of a card with a product id. This
replaces "Fallback price sources" and "Priority of recent years".

#### Scenario: A matched card

- **WHEN** pokemontcg.io returns an older price for a card with a product id
- **THEN** the card's price does not change
