# Contributing

Thanks for your interest! This is a small hobby project, so please open an issue to discuss larger changes
before sending a pull request.

## Ground rules

- **No build step, no frameworks, no npm dependencies** in the PWA (`web/`): vanilla ES modules only.
  Helper scripts and tests are Python (`tools/`); Apps Script and the Worker are plain JavaScript.
- **Backward compatibility is mandatory.** An update must never break an installed app or lose data:
  - IndexedDB: only add stores and fields; upgrades from any previous version must work, unsent edits must survive.
  - Sync protocol: new fields are optional, unknown fields are ignored; old clients keep working with a new backend
    and vice versa.
  - Spreadsheets: columns are only appended at the end; never rename, delete or reorder sheets or columns.
  - Every release bumps the service worker cache version in `web/sw.js`.
- **Photos stay in memory.** Never store or queue user photos on the device.
- All user-facing strings go to the dictionaries in `web/i18n/<code>.js`; a new key goes to every language (`en` is the source,
  the others are translations). `tools/test_i18n.py` checks keys, placeholders and plural forms.
- A strict Content-Security-Policy is served from `web/_headers`: no inline scripts; avoid inline event handlers
  (a new one needs its hash in `web/_headers`, `tools/test_headers.py` checks this). New external hosts must be added there too.
- Light, calm design (see `DESIGN.md`): no neon, no purple gradients.
- Do not commit secrets, `.dev.vars`, `.clasprc.json`, `.clasp.json` (your Apps Script binding; see `.clasp.json.example`), `.wrangler/` or data dumps.

## Development

```sh
make hooks          # once per clone: installs pre-commit and the git hooks (required)
make pwa-serve      # static PWA on http://localhost:8765
make test           # all tools/test_*.py (Node.js and Google Chrome required)
make lint           # every pre-commit check on the whole repo, as CI does
```

The git hooks are mandatory for everyone, including AI agents: gitleaks (secrets; public values allowed in
`.gitleaks.toml`), a block on files that must never be committed (`.env`, `.dev.vars`, keys, `BILLING.md`,
an `account_id` in Wrangler configs), commit author and committer emails limited to GitHub noreply addresses
(`<id>+<login>@users.noreply.github.com`), ruff for `tools/`, `node --check` for JavaScript, and whitespace and
line-ending fixes. CI runs the same checks in the required `pre-commit` job, so `--no-verify` does not help.

See the [README](README.md#run-locally) for running the Worker locally and the test prerequisites.

## Pull requests

1. Fork and create a branch from `main`.
2. Keep changes focused; add or update a `tools/test_*.py` check for behaviour you change.
3. Run `make test` (the git hooks run on commit) and make sure CI is green.
4. For storage, protocol or sheet changes, describe how you checked upgrading from the previous version
   (`tools/test_upgrade.py` covers IndexedDB).
5. Requirements live in `openspec/` ([OpenSpec](https://github.com/Fission-AI/OpenSpec)); a new feature
   usually comes with an OpenSpec change.

Commits, code comments, docs and OpenSpec documents are in English. Russian lives only in the UI dictionary
(`web/i18n/ru.js`) and the pages built from it; `tools/check_cyrillic.py` (a pre-commit hook and part of `make test`)
enforces this, see `.cyrillic-allowlist`.

## Reporting bugs

Use the issue templates. For security problems follow [SECURITY.md](SECURITY.md) instead.
