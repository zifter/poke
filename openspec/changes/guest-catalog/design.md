# Design

## Context

Backend @27 reads the reference data from a separate spreadsheet shared for viewing by link.

## Goals / Non-Goals

The first launch and the catalog are available without setup. Guest edits are stored on the device. Accounts and data migration are implemented separately.

## Decisions

- The GET for reference data works only when the separate spreadsheet is configured. It reads the catalog, sets, species and booster prices using a fixed set of fields. Cloudflare caches the shared response.
- The PWA picks the path by whether a token exists. Guest requests refresh the catalog and its metadata. Personal stores and private API cursors stay in the existing flow.
- The guest catalog is refreshed on first launch, then automatically once a day and manually by a button. Search, prices and personal edits work from the local copy.

## Risks / Trade-offs

The first launch needs network. If the source is unavailable, the loaded catalog is kept, and with an empty cache the app offers to retry the download.
