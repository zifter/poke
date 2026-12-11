## Context

The app supports sync via Apps Script with a token and via DriveAccount with a Google session.

## Goals / Non-Goals

Management is available to the owner of a synced collection. A guest can open a link without an account. The local guest collection stays on the device until sync is connected.

## Decisions

For the legacy owner, Apps Script stores link definitions in a new CollectionShares sheet of the personal spreadsheet. For Drive, definitions are tied to the account's Durable Object. A random identifier allows only reading a specific selection. On open, the service filters Cards by uid and qty and builds the response from an allowlist of fields. The viewer page is separate from the main PWA and does not open IndexedDB.

## Risks / Trade-offs

Viewing requires network and an available spreadsheet. Anyone who has the link can forward it to another person. Revoking stops subsequent reads.
