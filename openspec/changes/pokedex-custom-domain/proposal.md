# Proposal

## Why

The app needs an address on the owner's domain for new users and future trading features.

## What Changes

- Connect the agreed `zifter.dev` subdomain to the existing Cloudflare Worker.
- Allow Google sign-in and loading the personal collection on both addresses.
- Keep access to local data on the old address.

## Capabilities

### New Capabilities

- `custom-domain` — the PWA and Google OAuth working from an additional trusted address.

### Modified Capabilities

Google Drive uses the callback of the address where the user started signing in.

## Impact

Cloudflare connects the domain and certificate. The Google OAuth client gets one more allowed redirect URI.

## Compatibility

The IndexedDB schema, the sync protocol and sheets are kept. Each address has its own local data and session. The cloud collection is determined by the Google account.

## Non-goals

A forced redirect, moving IndexedDB between addresses and implementing card trading.
