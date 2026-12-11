# Proposal

## Why

Security review 2026-12-11 (both reports, medium): the feedback table grew without bound, and the public summary
`/api/feedback/stats` read the whole table on every request. The Durable Objects read and write quota is shared per account —
exhausting it would also stop Drive sync. Separately: the admin token was not compared in constant time, and the length
was checked on the submitted value, not on the secret.

## What Changes

- The summary is computed on write: the `counters` table changes in the same transaction as the answer (replacing an answer subtracts
  its previous contribution). The summary reads tens of rows. The old database is recounted once (`feedback_meta.counters_v1`).
- Free text is kept for 180 days: older text is erased, and an answer without languages is removed from the summary.
  The check runs once a day, during a write.
- Limits: at most 500 new devices per day and 20k answers in total; beyond that — 429 and a log line.
  A repeat from a known device (replacing the answer) goes through.
- `/api/feedback/stats` — from the data center Cache API for 5 minutes (from `rate-limit-hardening`).
- `ADMIN_TOKEN`: at least 32 characters (otherwise texts are closed), constant-time comparison (`sameSecret`), attempts
  under the feedback per-IP limit (3 per minute).

## Non-goals

- Turnstile on feedback submission (the in-app dialog stays without a captcha; limits and caps are enough).
- Moving texts to another storage.

## Capabilities

### Modified Capabilities

- `card-language-feedback` — bounded growth and a cheap summary.

## Impact

`worker/feedback.js`, `worker/edge.js`, `worker/index.js`, `tools/test_feedback.py`.

## Compatibility

IndexedDB, the sync protocol and sheets do not change; the PWA does not change. The DO gets new tables `counters`,
`feedback_meta`, `arrivals`; `answers` does not change. The summary response format is the same. An admin with a token shorter than
32 characters needs to set a new one (`wrangler secret put ADMIN_TOKEN`).
