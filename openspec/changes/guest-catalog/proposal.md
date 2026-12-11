# Proposal

## Why

A new user should open the app from a link and start using the catalog and a personal collection.

## What Changes

- Serve the shared catalog through a separate read route.
- Download the catalog on first launch without a token and keep it for offline use.
- Show that the guest collection is stored on this device.

## Capabilities

### New Capabilities

- `guest-catalog` — working with the shared catalog and a local collection without an account.

### Modified Capabilities

Guest mode extends the owner's sync from `offline-collection-pwa`.

## Impact

Apps Script reads a separate reference spreadsheet, Cloudflare caches the response, the PWA uses the existing IndexedDB.

## Compatibility

Private requests and cursors stay the same. The new route and the refresh mark in IndexedDB are added independently of them. The IndexedDB schema and sheets are kept.

## Non-goals

Sign-in, personal cloud sync for guests, moving the guest collection between devices, a price history chart in guest mode.
