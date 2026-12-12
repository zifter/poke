# Proposal

## Why

Security review of 2026-12-11 (Codex, medium): Worker handlers read the whole request body (`request.text()`,
`formData()`) and only then compared its length with the limit, so a rejected request had already used Worker memory
and CPU.

## What Changes

- A shared helper `readLimited(message, max)` in `worker/edge.js`: a declared length over the limit is refused at once;
  otherwise the stream is counted while reading and cancelled as soon as it passes the limit. The answer is 413 before
  any parsing.
- Limits: `/api/event` 16 KB, `/api/feedback` 8 KB, trade requests (Drive, short code, old links) 64 KB,
  `/api/drive/sync` and `/api/drive/shares` 2 MB, `/api/photo` 8 MB + 256 KB + 64 KB of multipart overhead.
- Upstream responses are read with a limit too: an image for the mirror 8 MB, a catalog snapshot from Apps Script 64 MB.

## Non-goals

- The catalog push `PUT /api/catalog` is unchanged: the body streams straight into R2 with length and SHA-256 checks.
- Internal Worker -> Durable Object requests (the Worker builds those bodies itself).

## Capabilities

### Modified Capabilities

- `collection-sharing`: request body limit in the Worker.

## Impact

`worker/edge.js`, `worker/index.js`, `worker/feedback.js`, `worker/google-auth.js`, `tools/test_body_limits.py`.

## Compatibility

IndexedDB, the protocol and the sheets do not change. The limits are the same numbers as before, now in UTF-8 bytes
instead of characters; real bodies are far smaller. The PWA does not change.
