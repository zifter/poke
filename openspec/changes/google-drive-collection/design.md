# Design

## Context

The owner's collection uses a personal Apps Script; the guest PWA keeps edits in IndexedDB. Both modes use the same row identifiers.

## Goals / Non-Goals

The user's personal Google spreadsheet becomes cloud storage for both groups. Migration happens after an explicit connection, keeping local edits on error.

## Decisions

- OAuth authorization code with state and PKCE checks. The refresh token is encrypted and stored in the account's Durable Object. The HttpOnly session cookie holds a signed identifier. Cloudflare storage keeps the connection data.
- One Google account and one personal spreadsheet per local profile. Signing in again finds the existing file. A mismatching account does not accept this profile's data.
- The first sync migrates the local snapshot, then only changed rows are sent. Writes to Google are serialized per account; operations are idempotent by uid and updated_at. The ACK clears dirty only for the sent version.
- The owner first fully reconciles the old collection and log, then explicitly confirms the migration. The old spreadsheet is kept as a backup. The old server is turned off after checking that all installed clients have migrated.

## Risks / Trade-offs

A real check needs a Google OAuth client. When consent has expired, the app asks to sign in again and keeps the local queue.
