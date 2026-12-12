## Why

Sharing currently mixes creating a link, nearby transfer, existing links and incoming requests. A collector handing a phone to a friend needs a quick way to pick one action without exposing other links or requests.

## What Changes

- Offer three choices to connected collectors and open nearby transfer directly for guests.
- Show a QR code after creation or explicit selection. Keep expiry and optional naming together.
- Give trade requests their own Collection button with the new request count.

## Capabilities

### New Capabilities

- `share-dialog` covers the task chooser and the inbox entry point.

## Impact

The PWA reuses the current sync protocol, link cache and QR formats. No migration or backend release is needed.
