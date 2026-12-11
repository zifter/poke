## Context

TCGdex gives a card `variants_detailed`: `type` (`normal`, `holo`, `reverse`), optional `foil`
(`pokeball`, `masterball`, `cosmos`, `gold`, `league` …), `stamp` (a list: `set-logo`, `staff`, `1st-edition` …),
`subtype` (`shadowless`, `unlimited`, `no-e-reader` …), `size` (`standard`, `jumbo`) and `pricing` (Cardmarket and
TCGplayer) on each record. REST returns prices one card at a time; GraphQL (`cards(filters:{id:"<set>-"})`) returns
`variants_detailed` without prices, but for the whole set at once. The catalog is stored in the `Catalog` sheet and served as a snapshot;
collection rows have a text `variant` column.

Constraints: free Cloudflare (we don't touch the Worker — the snapshot only grows), Apps Script UrlFetch quotas,
sheets — columns only appended, backward compatibility with installed PWAs and users' spreadsheets.

## Goals / Non-Goals

**Goals:** know the finishes of each card and the prices of special finishes; add a card in a specific finish; see
"base / master" progress per set; break nothing in old collections.

**Non-Goals:** grand master, recognizing the finish from a photo, finishes in the wishlist, finish price history.

## Decisions

- **The finish key is a string in the existing `variant` column.** `[type, foil, subtype≠unlimited, stamp-*…, size≠standard]`
  joined by dots: `reverse.pokeball`, `holo.cosmos`, `holo.stamp-set-logo`, `normal.shadowless.stamp-1st-edition`,
  `holo.jumbo`. A record without foil, stamp, subtype and with the standard size is the old `normal`, `holo`, `reverse`.
  So no new column is needed in the collection and Drive sheets, rows are still distinguished by the (card, variant) pair,
  and old rows stay valid. Key characters are `[a-z0-9.-]`.
- **Tiers.** `base` — `normal`, `holo`, `reverse`; `master` — with `foil`, without stamp and subtype, standard size
  (Poké Ball, Master Ball, Cosmos, gold); `grand` — everything else (stamps, jumbo, early releases).
  Master set = all cards of the set (including secret ones) × finishes of the `base` and `master` tiers.
- **The `finishes` catalog column is a compact string**, not JSON: `normal|reverse|reverse.pokeball:0.25:0.28:0.02:0.3`.
  For special finishes, separated by `:` — CM trend, CM 30-day average, CM low, TCGplayer market (empty — none).
  Prices of the old variants stay in their columns. ~15 bytes per card — the snapshot grows by about 0.4 MB.
- **Collection: GraphQL per set + REST only for cards with special finishes.** About 170 GraphQL requests and a few thousand
  REST every 30 days, at most 3000 REST per day (the UrlFetch quota is shared with prices). A set is written whole after
  successful parsing; if it did not fit in the allotted time, the set is retried in the next run.
  Matching with the catalog is the same as for TCGdex fallback prices: set by name or the promo set table, card by number
  and name. An ambiguous match is skipped.
- **Finish price.** For `reverse.*` — the Cardmarket `*-holo` fields if above zero, otherwise the regular ones; for the rest —
  the regular ones, otherwise `*-holo`. TCGplayer — `reverse-holofoil` / `holofoil` / `normal` by type. No price — the finish is
  "unpriced": substituting the regular version's price is not allowed, a Master Ball costs many times more.
- **Counting toward progress.** If the row's variant matches a card finish, it counts. Remaining `normal`, `holo`,
  `promo` fill an unfilled `normal` or `holo` of this card: the card dialog suggests "regular" by default,
  and many keep a holo rarity as `normal`. `reverse` counts only as `reverse`. A card without finish
  data is one "any variant" slot.
- **Overwriting data.** The job writes only `finishes`, an empty `illustrator` and `updated_at` of changed rows;
  before the first write — a copy of the sheet `Catalog_backup_finishes` (once).

## Risks / Trade-offs

- TCGdex has incomplete data for early eras (for example, some Sun & Moon and XY sets have only `normal`): the master set there
  is smaller than in reality. This is visible in the "master" count and will be fixed together with the source.
- Stamp and subtype keys are shown human-readably from the English TCGdex names (`Stamp: set logo`); known
  finishes are translated.
- An old PWA before the update values a new finish at the regular price and shows the key as is — no data is lost.
