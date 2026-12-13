## Context

"In transit" rows live in IndexedDB (`incoming`, database version 5), go through push/pull with the collection and
are stored in the `Incoming` sheet. Backward compatibility forbids deleting stores, sheets or columns and losing data.

## Goals / Non-Goals

Goal: no "in transit" anywhere in the interface and no code that creates, receives or counts these rows.
Non-goal: deleting or migrating stored rows, the sheet or the sync protocol field.

## Decisions

- `setIncoming` only keeps `S.incoming`; nothing derives counts from it, so old rows cannot leave ghost badges.
- `addCards` no longer opens the `incoming` store; legacy rows stay byte-for-byte as stored (and unsent ones still sync).
- Purchase evaluation and booster comparison use owned species only (`S.dexQty`).
- The "In transit" CSV stays the way to get the data out; the button appears only while a row is still in transit.
- The `--way` and `--way-soft` tokens stay: binders and the labeling studio use them.

## Risks / Trade-offs

A user with open orders from an older version can no longer mark them received in the app; the cards are added as usual,
and the rows remain in the spreadsheet and the CSV. The historical changes `incoming-orders`, `csv-export`, `master-set`
and others still describe the feature as it was; this change supersedes their "in transit" interface parts.
