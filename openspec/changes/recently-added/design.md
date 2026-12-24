# Design

## Source of dates

`Cards.added_at` is written once, when a row is created. A repeated copy raises `qty` of the same row, so the row alone cannot
date it. The activity log already has what is missing: every add writes, in the same IndexedDB transaction as the row, the time
and the quantity before and after. The log is append-only and synced to the spreadsheet and other devices.

Options considered:

1. A new per-copy store or an "added dates" column. It duplicates the log, needs a schema change in three places, and starts
   empty. Rejected.
2. **Compute from the log, with `added_at` for copies older than the log.** Works for past purchases at once. Chosen.

Rules: only `collection` entries count, because a `sync` entry repeats changes already logged by the device that made them. A
spreadsheet edit without a known previous quantity is not an addition. Copies older than a row's first log entry take the row's
`added_at`; without one they are undated: they count as owned before every session and are shown only as "Added earlier".
In Google Drive mode a quantity typed directly into the spreadsheet is not logged and is not shown as an addition.

## Sessions

A session is a burst of collection changes with pauses of at most 4 hours. Grouping by calendar day splits an evening of
scanning at midnight and merges a morning and an evening purchase; 4 hours survives a meal break and still separates those.
The gap is one constant, and sessions are not stored, so it can change later without a migration.

Within a session each card counts by how much its number of copies grew, over all variants. So "−1" after a mis-tap, or
replacing a wrong variant, does not inflate the numbers. Removing a card after the session does not rewrite history.

New is a card (`card_id`, any variant) with no copies right before the session. Its first copy is new, everything else is an
extra copy, so new + extra = total.

## Value

Today's price of the added copies, by the same rule as the collection value; copies without a price are counted apart. The
value is hidden in the "no prices" mode.
