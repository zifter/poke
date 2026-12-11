# Proposal

## Why

The Pokédex shows progress by Pokémon species. A collector also needs checklists of characters, stadiums, items and energies across the whole catalog.

## What Changes

- Add a section switch to the "Pokédex" tab, search, progress and ownership filters.
- Open a list of editions with prices, collection marks and a jump to the card dialog. For a character, also show Pokémon cards whose name includes the character's name.
- Extend the catalog in the spreadsheet with subtypes and confirmed character names for ambiguous cards.

## Capabilities

### New Capabilities

- `thematic-dex` — themed checklists with progress and offline browsing of editions.

### Modified Capabilities

## Impact

The change affects the Apps Script catalog import, the Catalog sheet and the "Pokédex" tab in the PWA.

## Compatibility

New columns go to the end of Catalog and are passed through the existing pull. The IndexedDB version and the push protocol are kept. A catalog of the previous format works for the existing screens. Sections fill in as background enrichment progresses.

## Out of scope

Lists by artist, labeling characters from each card's image and new layout rules for physical binders.
