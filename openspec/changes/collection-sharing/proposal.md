## Why

The owner wants to show a friend the collection, and show another person a selection for trading. Each audience needs its own view link.

## What Changes

The collection gets creating, copying and disabling named links. A link shows the whole synced collection or selected items, taking the card variant into account.

## Capabilities

### New Capabilities

- `collection-sharing` — independent links to view cards without signing in.

### Modified Capabilities

## Impact

The collection screen, the Worker and Apps Script handlers change. The personal spreadsheet stays private.

## Compatibility

Existing IndexedDB, sheets and push/pull messages keep their format. The new CollectionShares sheet is added when the first link is created in Apps Script. Link management uses separate operations.

## Non-goals

Co-editing, publishing to the catalog and sending links to specific people are out of scope.
