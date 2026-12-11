# Proposal

## Why

The owner decided (2026-12-10): cards are English only for now; instead of supporting non-English prints, find out whether
they are needed. For that the app needs a feedback button with the question "What language are your cards in?" and a count of answers
per interface language (threshold from the plan: "not only English" > 25% with ≥ 100 answers).

## What Changes

- A "Feedback" button on the home page and in settings: card languages (English, German, French, Italian,
  Spanish, Portuguese, Japanese, other; several allowed) and optional text. No name or email.
- An answer is tied to a random device id (`meta.feedbackId`, not linked to the collection or account); sending
  again replaces the previous answer. The server stores only the SHA-256 of the id.
- Worker `POST /api/feedback` → Durable Object `Feedback` (SQLite, one for everyone). `GET /api/feedback/stats` — a public
  summary without texts; `GET /api/feedback/messages` — texts, only with the `ADMIN_TOKEN` secret. Limit of 3 per minute per IP.
- `tools/feedback_report.py` — summary and threshold mark.

## Capabilities

### New Capabilities

- `card-language-feedback` — feedback and card language counts.

## Impact

`web/feedback.js`, `web/app.js`, `web/i18n.js`, `web/index.html` (styles), `web/sw.js` (v77), `worker/feedback.js`,
`worker/index.js`, `wrangler.jsonc` (DO `Feedback`, migration `feedback-v1`, `FEEDBACK_LIMIT`). Test `tools/test_feedback.py`.

## Compatibility

IndexedDB — only new meta keys. The sync protocol and sheets do not change. The new DO class is added by a migration.
