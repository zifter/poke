# Proposal

## Why

Themed collections by illustrator (Mitsuhiro Arita, Atsuko Nishida, Sowsow) are currently kept in separate spreadsheets
(needs analysis, §2.7). The field exists in the sources: `artist` in pokemon-tcg-data, `illustrator` in TCGdex.

## What Changes

- Catalog (Apps Script): the `illustrator` column is appended to the end of the `Catalog` sheet. The catalog import fills it
  for new cards and backfills known cards with an empty value (the same pokemon-tcg-data dump that is already downloaded);
  promos from TCGdex get `illustrator`. After release, one extra catalog pass (`ILLUSTRATOR_REVISION`).
  Changed rows get a new `updated_at`, so pull by `catalogSince` picks them up.
- The field gets into the catalog snapshot (`/api/catalog`, pull) by itself: the snapshot returns all sheet columns.
- PWA: search `artist: name` (also `illus:`, `illustrator:`, «иллюстратор:») — all cards of the illustrator, newest sets first.
- PWA: an "Illustrators" section in the Pokédex — a list of illustrators with "owned / total cards" progress, search,
  an "owned / missing" filter, a screen with all cards of an illustrator.
- Card dialog: "illus. <name>" — a link to the illustrator screen.

## Non-goals

- Manually editing the illustrator, merging different spellings of a name (grouping ignores case and diacritics).
- The illustrator in the user's collection sheet.

## Capabilities

### New Capabilities

- `catalog-illustrator` — illustrator in the catalog, search and Pokédex.

## Impact

`src/Code.js` (column, import, promos, extra pass), `web/core.js` (search), `web/thematic-dex.js`,
`web/app.js`, `web/net.js`, `web/i18n.js`, `web/sw.js` (cache v89); tests `tools/test_illustrator.py`,
`tools/test_thematic_dex.py`.

## Compatibility

- `Catalog` sheet: the column is only appended at the end; the header is set if the cell is empty, a foreign header is
  an error with no write. Existing values are not overwritten; an empty source response erases nothing.
- Protocol: a new field in catalog rows. The old PWA maps columns by name and gets an extra field harmlessly.
  The new PWA with the old backend does not see the field: the section shows "will appear after the catalog updates", search is empty;
  the field from the previous snapshot is kept if the new snapshot did not send it.
- IndexedDB: a new field in catalog objects, same database version.
- Release order: Apps Script (`make push`), then the PWA.
