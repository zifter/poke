# pokemon-collection — context for agents and contributors

`CLAUDE.md` imports this file (`@AGENTS.md`); edit only this file.
What it is and how it works — [`README.md`](README.md) (EN) and [`README.ru.md`](README.ru.md). Requirements and decisions —
`openspec/` (`openspec/config.yaml`, changes in `openspec/changes/`). How to contribute — [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Product requirements (non-negotiable)

- English cards. Guest mode with the collection on the device; Google sign-in — the collection in a spreadsheet in the user's Drive.
- **Offline**: the catalog with prices and the collection in IndexedDB; the "set code + number" search → price and "do I have it" without network.
  Sync by a button and automatically when the network appears.
- **Photos stay in memory only**: never stored or queued. On-phone recognition (`detect.js`, `phash.js`,
  `embed.js`, `numstrip.js`) works offline; Gemini — only with network and the user's key, in parallel, its answer
  is merged with the local one. The exception is the opt-in upload to the private training set after "Add".
- **We collect prices ourselves** every 3 days from the open daily exports (the Cardmarket price guide, TCGplayer through tcgcsv.com); TCGdex gives
  the product ids, pokemontcg.io is only for cards without them. History is our own snapshots for the last 3 months. No paid APIs.
- **Backward compatibility is mandatory**. An update must not break the installed app, lose data or
  require manual steps:
  - IndexedDB: only add stores/fields, upgrade from any past version, unsent edits are never lost;
    a blocked upgrade waits instead of failing.
  - push/pull protocol: new fields are optional, unknown ones are ignored; dirty is cleared only after the server confirms.
  - Spreadsheets: columns are only appended at the end; never rename, delete or reorder sheets and columns;
    migrations are idempotent, with a backup before overwriting data.
  - Deploy: backend first, then the PWA; every release bumps the cache version in `web/sw.js`.
- New requirements go to OpenSpec (`npx -y @fission-ai/openspec@2.1.1 …`): artifacts in English;
  check with `openspec validate <change> --strict`.

## Working rules

- A build-free PWA: vanilla ES modules, no frameworks or npm dependencies. Helper scripts and tests are Python (`tools/`).
- All interface strings go to the `web/i18n/<code>.js` dictionaries: a new key goes to every language (`en` is the source, `ru` has its own text,
  the rest are translated from English); `tools/test_i18n.py` checks keys, substitutions and plural forms.
- Developer-facing text is in English: code comments, docs, OpenSpec, tests, logs, tool output and commits.
  Russian stays only in the UI dictionaries, landing pages built from them and `README.ru.md`.
  `tools/check_cyrillic.py` (a pre-commit hook, and `tools/test_cyrillic.py` in `make test`) fails on Cyrillic outside `.cyrillic-allowlist`;
  intentional Russian goes in «guillemets» (docs) or on a line with a `cyrillic-ok: <reason>` comment (code, UI test fixtures).
- CSP in `web/_headers`: no inline scripts; a new inline handler needs its hash in `_headers`, a new external host goes there too
  (`tools/test_headers.py` checks).
- A calm design, light and dark themes (DESIGN.md), no neon or purple gradients. Colors are only `web/theme.css`
  tokens (a new one goes into both palettes; `tools/test_theme.py` checks).
- Never commit secrets: Worker secrets — `wrangler secret put` (locally `.dev.vars`, see `.dev.vars.example`),
  the Apps Script sync token — Script Properties, the Gemini key — on the user's device.
- Commits in English. Never `git reset --hard`.
- **Git hooks are mandatory** for everyone, including agent workers: `make hooks` in every working copy before the first commit
  (pre-commit: gitleaks, forbidden files, commit email only `…@users.noreply.github.com`, ruff, `node --check`,
  whitespace and line endings; config — `.pre-commit-config.yaml`, gitleaks exceptions — `.gitleaks.toml`).
  Do not use `--no-verify`: the required `pre-commit` CI job runs the same checks.

## Layout

| Path | What |
|---|---|
| `web/` | PWA: `index.html`, `app.js` (screens), `core.js` (IndexedDB, search), `net.js` (sync, Gemini), `sw.js`, photo recognition, `i18n.js` |
| `worker/` | Cloudflare Worker: `/img/` image mirror (R2), `/api/catalog`, `/api/price-history/<set>`, Google Drive OAuth and sync (a Durable Object per account), read-only shared links, `/api/labels/` — the owner's labeling studio (`web/studio.html`, private bucket `poke-labels`) |
| `src/` | Apps Script: catalog and prices (hourly trigger), the legacy token sync API |
| `tools/` | Python: `test_*.py` tests, recognition index builds (`build_phash.py`, `train_embed.py`, `build_strip.py`), the `recog_bench.py` benchmark, `labels.py` (the labeling studio CLI) |
| `brand/` | brand and social assets outside the PWA (the 256×256 Reddit avatar), see `brand/README.md` |
| `cloudflare/` | Cloudflare settings outside `wrangler.jsonc` (the WAF rule; applied by `tools/cf_waf.py`) |
| `openspec/` | requirements and design per change |

## Commands

| Command | What |
|---|---|
| `make hooks` (`make setup`) | install pre-commit and git hooks — required before the first commit |
| `make lint` | all pre-commit checks over the repository (like the `pre-commit` CI job) |
| `make pwa-serve` | PWA static files at <http://localhost:8765> (without Worker routes) |
| `make dev` | Worker + static files locally (secrets in `.dev.vars`); Wrangler is the exact `WRANGLER_VERSION` from the `Makefile` |
| `make test` | all `tools/test_*.py`: Node.js 24, Google Chrome (`CHROME=…`), for recognition — `tools/.venv` with Pillow and numpy |
| `make landing` | landing pages `web/<code>/`, `about.html`, `sitemap.xml` (`tools/build_landing.py`) and `og-<code>.jpg` from the dictionaries — after editing `about.*` or the language list; `tools/test_landing.py` checks they are built |
| `make phash` | photo recognition indexes (image cache in `~/.cache/pokemon-collection`) |
| `make bench` | photo recognition benchmark |
| `make browser-bench` | recognition time in headless Chrome (`THROTTLE=1,4,6` — CPU throttling) |
| `make push` / `make deploy` | upload Apps Script (clasp) / update the Apps Script web app |
| `make pwa` | publish the Worker and `web/` (wrangler) |

## Tests and CI

- `make test` before every PR and release. CI (`.github/workflows/ci.yml`) runs it on Ubuntu for every push to main and every PR;
  next to it, the `pre-commit` job — hooks over all files, gitleaks over the whole history and author/committer emails of PR commits.
- `Index freshness` (`.github/workflows/index-freshness.yml`, daily): `tools/check_index.py` fails when a catalog card with a working
  image is missing from `web/phash.json` (new promos get images later) — rebuild with `make phash`, bump `web/sw.js`, PR, deploy the PWA.
- Storage, protocol or sheet changes are checked by upgrading from the previous version on old data:
  `python3 tools/test_upgrade.py` takes from git the last commit of every past IndexedDB version (needs the full history).

## Deploy (for your own installation)

1. Create your own resources and put them into `wrangler.jsonc`: R2 buckets (images, training set, routes), a domain, `SYNC_URL`.
2. Worker secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `DRIVE_ENCRYPTION_KEY`, `CATALOG_PUSH_TOKEN` (`wrangler secret put`);
   for the Worker invocation alert — `CF_ACCOUNT_ID`, `CF_ANALYTICS_TOKEN`, `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO` (Email Routing on the domain).
3. Apps Script: `make login`, `make create SHEET=<spreadsheet id>`, `make push`, `make deploy`; the web app URL goes to `web/sync-url.js`
   and `SYNC_URL`. Apps Script pushes the catalog snapshot to R2 itself: Script Properties `CATALOG_PUSH_URL` (the Worker URL)
   and `CATALOG_PUSH_TOKEN` (= the Worker secret); without them the Worker Cron pulls the snapshot.
4. Backend first, then `make pwa`. Commit and push before deploying; deploy from the current `main` HEAD.
   Rollback and restore: [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

## Gotchas

- `clasp create-script --parentId` without `--type`; clasp overwrites `src/appsscript.json` → `git checkout src/appsscript.json`.
- `.clasp.json` (the binding to your Apps Script project) is not in git: `make create` writes it, the example is
  `.clasp.json.example`; in an older checkout `make push` restores it from git history.
- After adding scopes to `appsscript.json`, the script must be re-authorized in the spreadsheet UI.
- The pokemontcg.io API often returns 500/502 — retry everywhere.
- Images: scrydex uses the number without leading zeros (`mep-79`) and returns a card back for a nonexistent number (MD5 `f294d6fb…`).
- images.pokemontcg.io without an Origin answers without CORS and without Vary: after a regular `<img>`, the HTTP cache breaks a CORS request
  for the same image (3D binder, canvas). The SW uses `cache: 'reload'` for CORS, binder3d retries with `?cors=1`.
- `<input capture>` on Android does not allow picking a photo from the gallery — hence our own camera screen `web/camera.js`.
- Python and SSL on macOS: `SSL_CERT_FILE=/etc/ssl/cert.pem`.
- Gemini from the browser: CORS works; on a 400 with a response schema — retry without the schema.
