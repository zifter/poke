# Proposal

## Why

The owner wants to know how many new cards the last purchase brought. The collection shows only totals, and the log lists
single changes without counting them.

## What Changes

- A "Last addition" tile on the home page: how many cards, how many of them new and how many extra copies, and when.
- A "Recently added" screen: the latest addition (total, new, extra copies, value now, card thumbnails) and the history of
  additions. A history row opens that addition with its list of cards. Nothing is collapsed.
- An addition is a burst of changes: a pause longer than 4 hours starts a new one.

## Capabilities

### New Capabilities

- `recently-added` — addition sessions and their statistics.

## Impact

`web/additions.js` (new, pure), `web/app.js`, `web/index.html` (styles), the nine `web/i18n/*.js` dictionaries, `web/sw.js` (v142).
Tests: `tools/test_additions.py`.

## Compatibility

No new IndexedDB stores or fields, no protocol, sheet or backend change: the numbers are computed from the activity log and
`Cards.added_at`, which every installed version already writes and syncs. Cards without a date count as "earlier".
