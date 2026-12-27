# Design

## Layouts and evidence

A layout is supported only if its real header was seen in a file exported by the app or in a published importer. It is detected by
column names, never by position, so added or reordered columns do not break it. The rows in `tools/import_fixtures/` are invented;
only the headers are real.

| App | Evidence |
|---|---|
| Poke | `web/export.js` |
| Collectr, 14 and 16 columns | [export, 14 columns](https://github.com/valuetrainerpro/valuetrainerpro/blob/ff5778ddbddae465155ca99face8294ffb2be8c2/export.csv), [another](https://github.com/antitled/abaday-dashboard/blob/75bb81088315432da559189e9101e0a7674e2ff7/collectr-data.csv), [16 columns](https://github.com/ojandali93/truepoint-server/blob/fbeb1e0050c265e378e15c26759e3d02f0dd16e0/fixtures/export%20(1).csv), [another](https://github.com/BreadMakesYouFull/pokegridview/blob/35862e6970f8f2d6eed9bc57f6fa896b2800298d/cards.csv), [help page](https://getcollectr.notion.site/Import-Export-Your-Collection-9aa6e5f4d0cd4efb995dadc992760c8e) |
| TCGplayer app | [export](https://github.com/pmerrild/ptcg_collection/blob/8d230c8dcbe271b6d0ad6be1606a5d58ed60890a/fixtures/TCGplayerCardList.csv), [set names](https://tcgcsv.com/tcgplayer/3/groups), [help page](https://help.tcgplayer.com/hc/en-us/articles/115009506407) |
| TCG Collector | [export](https://github.com/shiftregister-vg/card-craft/blob/3ba1163f1bcabefedc7ca2f099b746840f937a5e/docs/tcgcollector-export-example.csv) |
| PriceCharting | [export](https://github.com/lootlabs412/loot-labs/blob/4bc585c038cfd725cfb41a121a1d2ccb2f82e5d8/collection_20260809.csv) |
| Dragon Shield | [importer specification with a sample](https://github.com/gengar200005/pokemon-tcg-guide/blob/2185d56d39d6cb0a60827a1460e522411a14cb1f/pokemon-tcg-app-spec.md) |
| Sorted | [export](https://github.com/sinus0486/card-collection-tracker/blob/b2c7be4d36e4540066bd57d6d2f8404833303ddf/data/pokemon_all.csv) |

Overview used as a starting point:
[tracker export formats](https://github.com/ry-cen/prizecheck/blob/ae8c94833d6d262fa916b6139f2e3edda1b3a0d2/docs/planning/collection-import/wayfinder/research/tracker-export-formats.md).
Dragon Shield is the weakest: only the `Normal` printing was seen for this game, so other printings the catalog cannot confirm are asked about.

### Not supported

- **Dex**: exports CSV (iOS, paid plan), the columns are not published. A sample file is needed.
- **pkmn.gg**: no official CSV export found, only a third-party user script.
- **Cardmarket**: no collection export; shipment files hold product ids only, which the on-device catalog does not have.
- **Pokellector**: no export.
- **TCGplayer legacy export**: product ids only, the header is unconfirmed.

Any of them that has a name or number and a set can still be imported by choosing the columns.

## Matching

1. Not for this collection, final: another game, sealed products, wishlist rows, zero or unreadable quantities.
2. Our own `card_id` decides, if the name agrees.
3. Otherwise set → number → name. All three must agree (a card without a number: the only one with that name in the set).
4. Then the finish. It must be one the catalog has for this card. A file without a finish is certain only for a card with a single one.
5. Everything else is skipped with a reason: non-English and graded cards, special prints named in brackets, an unknown set, number, name
   or finish, several candidates. Nothing of it is added by itself; the user may open a row and pick a card.

When the user names the columns, the screen asks only for the name, set, number, quantity and variant, with the known headers filled in. Set code,
condition, language and grade are taken by their header if it is recognised. A cell such as "Japanese" or "PSA 10" in any other column
skips the row, so a foreign or graded card is not added because its column was not asked about.

Checked on eight public exports (6,586 rows): of the English ungraded card rows about nine in ten match by themselves; the
rest are mostly sets that the catalog does not have. These files are not in the repository, they are other people's collections.

## Simplicity

The flow is: choose a file, see the total, tap one button. The first version had a choice between topping up and adding all copies, a question about the
currency, a warning about repeated files, columns by hand for known layouts and a card per reason with selects. The owner found it too complex, and each
of these has a safe answer without asking, so they were removed before the release.

## Quantities and repeated files

The file is a full list: a card and finish are topped up to the quantity in the file. Conditions count together, and normal/holo count as one if the
catalog has only one of them, because apps record these differently for the same copy. Copies are never removed. The same or a newer file
of the same app therefore never doubles anything, and a repeated file simply says that everything is already in the collection.
A file with only new purchases of cards that are already owned does not add them: they are added in the app.

A row that already has copies only grows: its price, note, date and binder stay. This also keeps undo exact.

## Undo

Undo subtracts the copies the import added, by row, not below zero. Later purchases and edits stay. It is itself a log entry.

## Recently added, orders, wishlist

An import moves a collection, it is not a purchase: it makes no addition session and does not extend one; its cards count as owned
afterwards. The overview shows "Imported from files: N". Orders on the way are never closed, the wishlist does not change.

## Price and date

The model has `price_eur`, `added_at` and `note`. The date and note are taken from the file. Prices paid are taken only from our own export, which
is in euros: other files do not name the currency. Several rows of the same card, finish and condition become one: average price, earliest date,
first note.

## Untrusted text

The file is limited to 20 MB and 50,000 rows, fields are cut to a fixed length, everything is escaped before it reaches the page, and lookup tables
ignore inherited properties. The Drive backend writes strings as `stringValue` and Apps Script as literals, so `=HYPERLINK(...)`
in a note never becomes a formula. Encodings: UTF-8, UTF-16, else Windows-1252.
