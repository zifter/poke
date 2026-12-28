# Design

## Source

| Option | Requests per refresh | Freshness |
|---|---|---|
| pokemontcg.io (before) | ~200 | Cardmarket 6–13 months old |
| TCGdex for every card | 21,000 and more | the same day |
| **Daily exports + ids from TCGdex** | **~225** | the same day |

Checked on 2026-12-27 on a random sample of 800 matched cards: 769 have a Cardmarket id, and all 769 have the same trend in the price guide
as in TCGdex; 742 have a TCGplayer id, 740 of them are priced by tcgcsv.com. 97% of the catalog matches TCGdex by set, number and name; explicit
ids for seven renamed sets add more. The whole refresh has one date, so a set is never half old and half new.

A product id is stable, so a card is asked again rarely: weekly without any id, monthly with one marketplace, twice a year with both. The first
fill is 21,000 requests, at most 10,000 a day out of the 20,000 UrlFetch quota: about 3 days. Sets are filled newest first. The first refresh runs
as soon as the daily limit is reached, so the oldest sets get their first point a day later than the others.

`cel25c` and `me55c` reprint cards with their original numbers, while TCGdex counts them from 1 (CC001, 001). They are matched by the name alone,
only if it occurs once in the set on both sides: 25 of 25 and 27 of 30 cards on 2026-12-28. TCGdex has no product ids for `bwp` and `sma`
(195 cards); they keep the pokemontcg.io prices and have no history.

One Cardmarket product claimed by two cards of a set is excluded for both, as before. While a set has cards that were never matched, a shared
product may go unnoticed, so the set keeps its previous prices.

## Frequency and size

Every 3 days: at most 31 points in 92 days, enough for a line. The exports are daily, but each refresh changes every catalog row, and devices
download the catalog again (about 1.2 MB compressed); daily points would triple that for little.

A set file holds integer cents per date. The largest set with all points and all four series is under 500 KB, a typical one is about 25 KB, the
whole history a few MB (R2 free tier: 10 GB). One refresh is about 180 reads and 180 writes.

## Building the files

Apps Script reads the file through the Worker with the push token, merges, prunes and writes it back, as with the catalog snapshot: the Worker
only streams (10 ms of CPU on the free plan). Only 404 starts a new file; any other failure leaves the stored one and retries hourly.
Batches of 10 sets with a pause stay within the zone rule of 50 API requests per 10 s.

Only values dated by the current refresh become a point. A price guide older than 4 days gives no point: a stuck export must not draw a flat line.

## In the app

- One marketplace per line, in the order the app prices a card. Switching marketplaces inside a line would look like a price jump.
- Special finishes have no history: they are priced monthly from TCGdex, not from the exports.
- The collection value is today's cards at past prices: buying a card does not look like growth. A card's gaps keep its previous price, days
  before its first point take the first price, copies without history are counted in the note.
- A file is requested again only when its last point is older than 3 days, at most once a day, at most about 3 sets per second.

## Not done

Points before the release are not imported: the `Prices` snapshots mostly hold the outdated source. The chart starts with the second refresh.
