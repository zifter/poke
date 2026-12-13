## Context

`rBulk` re-rendered itself with the Scan header when the toggle was tapped, but only `rScan` binds the Scan mode chips,
so after one tap Photo / Code and number / Scan a QR stopped responding. Removing the toggle removes the only
sub-renderer that re-rendered itself outside `rScan`; the other modes and segmented controls re-render through their
owning screen function and bind their own chips.

## Goals / Non-Goals

Goal: Scan > List is a single path to the collection. Non-goal: removing the "in transit" concept, its data or its
other entry points; that is an owner decision taken separately.

## Decisions

- Remove the toggle, `UI.bulkTarget`, `UI.bulkOrder` and the order fields instead of hiding them.
- Keep `addIncoming` and `inc.manual` (still used by the card dialog "Bought, on the way").
- The hint keeps one key (`bulk.hint`) and shows two examples instead of three.

## Risks / Trade-offs

Owners who pasted orders into "in transit" lose that bulk path; single cards can still be marked from the card dialog,
and all existing rows are shown and received as before.
