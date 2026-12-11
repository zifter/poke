# Proposal

## Why

A user connects their Google Drive for backup and for working from several devices. The owner moves to the same connection method.

## What Changes

- Add Google connection with the `drive.file` permission and creation of a personal spreadsheet.
- Add migration of the local collection and idempotent Google Sheets sync.
- Move the owner over after a full sync with the old spreadsheet. Remove manual token entry from the new interface.

## Capabilities

### New Capabilities

- `google-drive-collection` — connecting, migrating and syncing the personal collection.

### Modified Capabilities

The migration extends the existing sync from `offline-collection-pwa`.

## Impact

The Cloudflare Worker handles OAuth and Sheets API access. The PWA stores the association of the local profile with the account.

## Compatibility

The IndexedDB database keeps its current version. The new profile is stored in meta. The owner's protocol and the original sheets are kept until installed devices are migrated. A guest uses the existing shared catalog.

## Non-goals

Changing the shared catalog, choosing an arbitrary file, several profiles in one browser and moving the Gemini key to the new spreadsheets.
