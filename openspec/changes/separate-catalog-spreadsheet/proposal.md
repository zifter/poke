# Proposal

## Why

The catalog and the collection are now in one file. A separate catalog spreadsheet will make it possible to serve the reference data independently of the personal collection in the future.

## What Changes

- Create a private spreadsheet with card, set and species references, market prices and their history.
- Switch catalog reads and background updates to the new spreadsheet after checking the copy.
- Keep the personal sheets and progress formulas in the original spreadsheet.

## Capabilities

### New Capabilities

- `catalog-storage` — separate storage of shared data and a safe switch to it.

### Modified Capabilities

The storage location from the active `offline-collection-pwa` change is refined by a new requirement. The sync contract is kept.

## Impact

Apps Script gets access to a second spreadsheet. The original keeps personal data and the original tabs for recovery.

## Compatibility

The IndexedDB version, the push/pull format and the web app URL are kept. Existing tabs and columns stay in place. Until the switch, the API uses the original tabs.

## Non-goals

Public catalog serving, registration and syncing other users' collections.
