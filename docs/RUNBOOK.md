# Rollback and restore

A short guide for the owner of an installation: how to return to the previous Worker, PWA and Apps Script version, and
what cannot be rolled back. Release order is in `AGENTS.md` (backend first, then the PWA; deploy only from the current `main`).

## Before every release

1. `git fetch && git checkout --detach origin/main`: deploy from the current `main` HEAD, not from a branch. Several
   people (and agents) release from `main`; deploying an old branch would roll back someone else's release.
2. Record the current versions (they are the rollback targets):
   - Worker and PWA: `npx -y wrangler@<WRANGLER_VERSION> deployments list`, the latest `Version(s)`.
   - Apps Script: `npx -y @google/clasp@3.4.1 list-deployments`, the `@N` of the URL in `web/sync-url.js`.
   - WAF rule: `python3 tools/cf_waf.py` (prints the current rule) or copy the expression and threshold from the dashboard.
3. `make test`.

## Rollback

| What | How | Time |
|---|---|---|
| Worker + PWA (one version) | `npx -y wrangler@<WRANGLER_VERSION> rollback <version-id>` | seconds |
| Apps Script | `npx -y @google/clasp@3.4.1 update-deployment <deployment-id> -V <N>` (the previous version number); the `/exec` URL does not change | seconds |
| WAF rule | `python3 tools/cf_waf.py --apply` with the previous `cloudflare/waf-rate-limit.json` (from git) or edit it in the dashboard | a minute |
| Script Properties, Worker secrets | by hand: `wrangler secret put …`, script properties in the Apps Script editor | minutes |

The Worker and the PWA static files ship as one version: rolling back the Worker also rolls back `web/`. Installed PWAs
pick up the previous shell on the next start (the shell is network-first).

## What cannot be rolled back

- **IndexedDB on devices.** A new version may have raised the database version (`web/core.js`, `indexedDB.open(…, N)`)
  and added stores. An older PWA with a lower number cannot open that database. That is why the database only grows
  (AGENTS.md) and a fix ships forward instead of rolling the PWA back across a database version.
- **Sheet columns.** Columns are only appended; migrations are idempotent and copy the sheet before overwriting data
  (`Catalog_backup_*` in the catalog spreadsheet). Rolling Apps Script back does not remove new columns; old code ignores them.
- **Durable Objects.** Class migrations (`migrations` in `wrangler.jsonc`) are irreversible; new SQLite tables inside a
  DO stay after a code rollback. Old code does not touch them.
- **R2.** A rollback neither deletes nor restores mirror objects, catalog snapshots, short-link routes or training photos.
- **Emails, sent events**: already gone out.

## Restoring data

| Data | Where it lives | How to restore |
|---|---|---|
| Guest collection | IndexedDB on the device | on the device only; the server keeps no copy. The CSV export in the app is the only copy |
| Collection with Google sign-in | a spreadsheet in the user's Drive | the spreadsheet's version history in Google Drive (File → Version history); the DO only keeps the file id |
| Legacy token sync | the owner's spreadsheet | version history of the spreadsheet |
| Catalog and prices | a separate catalog spreadsheet | version history; `Catalog_backup_*` sheets; the R2 snapshot `catalog/catalog.json` is rebuilt by Apps Script (`pushCatalog`) |
| Price history | R2 `pokedex-images`, `price-history/<set>.json` | no versioning; it cannot be rebuilt from the past, a lost file starts again from the next refresh (every 3 days) |
| Drive accounts, links | SQLite in the `DriveAccount` DO | Durable Objects point-in-time recovery (30 days): `ctx.storage.getBookmarkForTime(t)` + `onNextSessionRestoreBookmark`; needs a one-off code change and a deploy; restores the whole object to time `t`, everything written later is lost |
| Feedback | SQLite in the `Feedback` DO | the same (PITR, 30 days) |
| Short-link routes | R2 `pokedex-private` | no versioning; the DO can write a route again (`op: short`) |
| Mirror images | R2 `pokedex-images` | refilled on their own (`/img/`, `make images`) |

Recovery targets (acceptable data loss and time to restore) are not set yet. Restoring a DO through PITR and a
spreadsheet from version history is worth testing once on a separate installation, recording the actual time.
