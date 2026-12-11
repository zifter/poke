# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report privately through GitHub: **Security → Report a vulnerability** on this repository
(private vulnerability reporting). Include what you found, how to reproduce it and the impact you expect.
You can expect a first reply within 7 days. Please give us a reasonable time to fix the issue before
disclosing it publicly.

## Scope

- The PWA in `web/` and the Cloudflare Worker in `worker/`, as deployed at <https://poke.zifter.dev> (and the former <https://cards.zifter.dev>).
- The Apps Script backend in `src/`.

Out of scope: third-party services the app talks to (Google, Gemini, Cloudflare, card image hosts and
price APIs), denial of service by sheer traffic volume, and findings that require a compromised device.

## Secrets

The repository contains no secrets. Deployment secrets live outside git:

| Secret | Where it lives |
|---|---|
| Google OAuth client secret, `DRIVE_ENCRYPTION_KEY` | Cloudflare Worker secrets (`.dev.vars` locally, git-ignored) |
| Legacy sync token `SYNC_TOKEN` | Apps Script Script Properties |
| User's Gemini API key | the user's device (IndexedDB); an encrypted copy may be stored in the user's own spreadsheet |
| Users' Google refresh tokens | encrypted in a per-account Durable Object |

Identifiers such as the Apps Script deployment URL in `web/sync-url.js` are public by design: the API is
protected by tokens, not by hiding its address.

If you accidentally find a real secret in this repository or its history, report it as described above.
