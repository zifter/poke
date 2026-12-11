## Why

On 2026-12-11 the owner decided to remove the "What language are your cards in?" question from the feedback dialog and keep only the
text field: the question distracts from the main point — what to improve or add.

## What Changes

- The feedback dialog is just a text field; the card language checkboxes and their strings are removed from all 9 dictionaries.
  An empty answer (no text) is not sent; the field label has no "(optional)".
- The client sends `{ id, ui, text }` without `langs`.
- **Compatibility:** the Worker and DO do not change and still accept answers with `langs` from clients with the old SW;
  old answers stay in the per-language summary. `tools/feedback_report.py` works with both old rows (with languages)
  and new ones (without).
- Service worker — cache `v97`. IndexedDB, the sync protocol and sheets do not change.

## Non-goals

- Removing the `langs` column in the DO and summary fields: old answers and old clients remain.

## Impact

`web/feedback.js`, `web/index.html` (styles), `web/i18n/*.js`, `web/sw.js`, `tools/test_feedback.py`, `tools/feedback_report.py`.
