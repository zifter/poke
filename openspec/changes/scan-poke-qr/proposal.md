## Why

Scan starts with manual lookup and misses the QR codes printed from collection links.

## What Changes

- Lead with Photo and rename the existing QR mode to Scan a QR.
- Recognize both Poke link and animated collection codes in both camera paths.

## Capabilities

### Modified Capabilities

- `collection-sharing` — extend QR recognition while preserving offline transfer.

## Impact

Camera, Scan, translations and browser tests. No protocol or storage changes.
