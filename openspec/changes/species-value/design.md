# Design

Figures below are from the production catalog of 2026-12-27: 17,695 cards with a species, 1,025 species, 1 to 218 cards per
species (the middle one has 14).

## The value is the median

| Option | Result on the catalog |
|---|---|
| Mean | One card decides: Bidoof is 23rd because of a single €1,064 card, while its typical card costs €0.24. Rejected. |
| Maximum | Answers "which species has a grail", not "which is valuable in general": Mudkip and Torchic are in the top seven with typical cards at €1.23 and €0.65. Shown next to the value and available as an order. |
| Number of cards over €10 | Grows with the number of prints: Pikachu is first with 109 of 218. Shown next to the value as "N of M". |
| Sum of prices | Has both flaws. Rejected. |
| Geometric or trimmed mean | Nearly the same top as the median, but it cannot be explained in one line. Rejected. |
| **Median** | Umbreon, Mew, Charizard, Gengar, Rayquaza on top; "half of the cards cost more, half cost less". Chosen. |

A composite score was not considered further: a number without a unit cannot be checked against a price. Equal medians are ordered by the
dearest card, then by number. A species with few cards is not penalized (Tyrantrum is 11th with 5 cards); the block shows the count.

## Prices that take part

- The regular printing of each card, by the app's usual rule: Cardmarket trend, otherwise the 30-day average, otherwise TCGplayer
  at the catalog's rate. Cards without a price are left out, never counted as zero.
- **Broken trends.** About twenty cards have a €0.02 trend next to an average of up to €588. When the trend and the average differ more
  than 4 times, the middle of the trend, the average and a third opinion (TCGplayer, otherwise the lowest listing) is used; without a
  third one, the lower. The median barely needs this; the dearest card and the count of expensive cards do.
- Prices where Cardmarket and TCGplayer disagree but the trend and average agree are kept: a European and an American price can
  honestly differ several times, and the catalog cannot tell which one is wrong. So a dearest card can still be off.
- **Old prices.** At the time of the change two thirds of the prices were older than 45 days, so excluding them would empty the
  result. They take part, and the block says how many are older than the app's stale limit (`STALE_DAYS`, 30 days since `price-history`). A price more than a year older than the newest in the
  catalog is left out. The cutoff is relative, so a device that has been offline for a year keeps its values. 180 days was tried and
  dropped a real €3,519 card.

The user's cards are valued like the collection total: by variant, with copies without a price counted apart.

## Where it is computed

On the device, in about 40 ms on a desktop for the whole catalog, and cached until the catalog, the rate or the currency changes. Nothing is stored, so
there is no migration and the price-history work can change how prices are collected without touching this.

"Expensive" is a round amount in the display currency: 10 for EUR, USD and GBP, 50 for PLN. With prices hidden, the amounts, the block
and the select are gone and the Dex is ordered by number.
