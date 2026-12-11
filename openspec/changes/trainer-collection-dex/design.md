# Design

## Context

The current catalog has a generic card type and does not store subtypes. The PWA already imports catalog fields by column name and stores whole records.

## Goals / Non-Goals

**Goals:** Themed progress across all sets, card versions with saved prices, working through the existing card dialog.

**Non-Goals:** The layout of new physical binders and full manual attribution of characters in artwork.

## Decisions

- Append `dex_kind` and `trainer_character` to the end of Catalog. Fill them during the pokemontcg.io and TCGdex import. Backfill existing records with a background job under the same lock as the import. Before the first metadata write into existing rows, save a backup of Catalog. Update timestamps together with the metadata.
- Use source types, the Pokémon Tool priority when overlapping with Item, and separate verified mappings for old gym leader cards and generic Supporter names. When a confirmed name is missing for an unambiguous Supporter, use the title or its name part. Do not count generic names with different characters without confirmation.
- Group Items and Stadiums by normalized name. Group basic energies by type. Determine a character's team by the owner explicitly named in the English Pokémon name.
- Count progress by the editions of a group in the collection. The "Missing" list also accounts for in-transit cards, like the current Pokédex.
- Keep the already received metadata locally if the next response comes from an old server without the new columns. Release the new PWA cache version after the backend.

## Risks / Trade-offs

Automatic import depends on source coverage. While part of the catalog has no subtypes yet, show the user the backfill status. The remainder of a generic name with an ambiguous character stays accessible without counting toward progress.
