# Proposal

## Why

The user's Google Drive spreadsheet is created as "Pokémon Collection". The product is "Poke Collection" (no accent),
and the sheet name is the one place in the user's own Drive where the app's name shows up.

## What Changes

- New sheets are created as "Poke Collection".
- The app already finds its sheet by the `appProperties` marker (`pokedex = pokedex-collection-v1`), never by name, so a
  rename cannot lose a user's sheet or create a duplicate. No lookup change is needed.
- An existing sheet found by the marker whose name is exactly the old default "Pokémon Collection" is renamed once to
  "Poke Collection" with one Drive `files.update` name patch. Best effort: an error never fails sync; transient errors are
  retried on a later sync. A sheet the user renamed by hand is left alone. The `drive.file` scope covers files the app created.

## Capabilities

### Modified Capabilities

- `collection-sharing` — the name of the user's Drive spreadsheet.

## Impact

`worker/google-collection.js`, `tools/test_sheet_name.py`, `tools/test_drive_oauth.py`, `PUBLIC_LAUNCH_PLAN.md`. No UI strings
name the sheet. The server-side catalog spreadsheet is the owner's and is not renamed.

## Compatibility

The Durable Object stores one more key (`named`, the file id already checked); old DOs simply check once. Sheets, columns and
the sync protocol do not change. Rollback: the previous Worker; renamed sheets keep the new name and are still found by the marker.
