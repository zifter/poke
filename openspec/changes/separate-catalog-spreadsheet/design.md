# Design

## Context

The current Apps Script is bound to the personal spreadsheet. One web API serves the catalog and the collection, and background jobs use a shared ScriptLock.

## Goals / Non-Goals

A second private spreadsheet becomes the source of the catalog and price history. Publishing data, creating accounts and changing the PWA are out of scope for this step.

## Decisions

- Under the shared lock, copy `Catalog`, `Prices` and `Packs`. Into `Sets` copy the seven reference fields, into `Dex` — number, name and generation. Personal per-set totals stay in the original `Sets`, to which the backend passes the reference columns and recomputes formulas when sets change.
- After checking the sheets and installing the manual-edit trigger, write `CATALOG_SPREADSHEET_ID` to Script Properties. Until then reads and writes go the original way. The migration keeps update timestamps, data and the state of background jobs.
- Use the existing API actions and cursors. Sets and the species reference arrive in the same format.

## Risks / Trade-offs

Access to two spreadsheets requires a one-time Google consent from the owner. The old tabs stay in the original file as a snapshot at the time of the move. On a failure before switching, the original spreadsheet keeps being used, and an unfinished private file can be identified in the execution log.
