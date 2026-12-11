## Context

The PWA gets the English catalog, rarities and the National Pokédex from the Google Sheet. The local collection index gives ownership by species offline.

## Goals / Non-Goals

**Goals:** a comparable estimate of regular slots, verifiable category rates, a count of known lot cards.

**Non-Goals:** forecasting box collation, rare combinations and the number of new species for an arbitrary number of packs.

## Decisions

1. We count missing Pokédex numbers. A card fits if it fills at least one gap. For statistics we count cards, for progress we count unique species. A category's denominator includes all its cards, including trainers and Pokémon already owned.
2. The standard English pack profile for the main Scarlet & Violet and Mega Evolution releases, plus 151, uses four Common slots and three Uncommon. Basis — [the Pokémon Support description](https://support.pokemon.com/hc/en-us/articles/360000981613-What-can-I-expect-in-a-Pok%C3%A9mon-Trading-Card-Game-booster-pack). We list confirmed identifiers. Special releases outside the list get a composition summary. For a group of N cards, K fitting and d slots, the uniform draw without replacement model gives a miss probability of `∏(N−K−i)/(N−i)` for `i=0…d−1`, or 0 if there are fewer than d available misses. Main groups are treated as independent; the overall chance over seven slots is 1 minus the product of misses. The model excludes the three foil slots. With price c we compare `c/p` as the expected spend until the first lucky pack, assuming independent packs and an unchanged list of gaps.
3. Pull rates refer to the exact English set. For 151 we use [TCGplayer pull rates](https://www.tcgplayer.com/content/article/Pok%C3%A9mon-TCG-Scarlet-Violet%E2%80%94151-Pull-Rates/b237df74-fbb0-40d0-9e13-d69ee6e804d9/) with the expected rarity composition from the article. If r is the share of packs with the category and the category has one matching slot, the estimate for a needed card of the category is `r × K/N` with equal card frequency. Categories are shown separately. We do not show a total probability over foil slots, since individual frequencies are known but joint outcomes and reverses are only partially covered.
4. Numeric estimates and a zero result for a complete set are available when the number of unique cards matches the metadata of the set and its subsets. For measured categories we also check N against the source. Promos, separate energy sets, Trainer Kits and subsets without their own boosters are excluded from the choice. Classic Collection, Trainer Gallery and Galarian Gallery cards are counted in their parent releases. For other unsupported sets the result is labeled as a catalog summary.
5. A lot uses the existing line parsing and strict matching by code/number without heuristically jumping to another set. The cost is divided only by the number of confirmed new species and uses the total price entered by the user. The input is temporary. Source links are available online; their names, rules and calculations are available offline.

## Risks / Trade-offs

- Sheet collation and special packs can affect real odds. The interface explicitly calls the numbers model estimates and states which slots the model covers.
- Extra prints and catalog discrepancies can distort the denominator. If the expected size does not match, percentages are hidden.

## Migration Plan

Bump the service worker shell version and include the evaluation module in its cache. No sheet or IndexedDB migration is needed.
