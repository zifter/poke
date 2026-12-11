## 1. Code

- [x] 1.1 `wrangler.jsonc`: `workers_dev: false`, `preview_urls: false`, `API_LIMIT`
- [x] 1.2 `worker/index.js`: shared limit, IPv4/IPv6 /64 key for all limits, `/api/config` cache; `worker/feedback.js`: summary cache
- [x] 1.3 `worker/usage-alert.js`: every hour, 24 h and 1 h windows, a pause between emails
- [x] 1.4 `cloudflare/waf-rate-limit.json`, `tools/cf_waf.py` (rule bounds), `tools/load_check.py`
- [x] 1.5 workers.dev references: `tools/r2-cors.json`, `README.ru.md`, `PUBLIC_LAUNCH_PLAN.md`, the `CATALOG_PUSH_URL` check in Apps Script
- [x] 1.6 Tests: `test_rate_limits.py`, `test_waf_rule.py`, `test_usage_alert.py`, `test_catalog_push.py`

## 2. After merge (owner)

- [ ] 2.1 Script Properties: `CATALOG_PUSH_URL` = `https://poke.zifter.dev` (not workers.dev)
- [ ] 2.2 `make pwa`; check that `https://pokedex.pokemon-collection.workers.dev/api/health` no longer reaches the Worker
- [ ] 2.3 `python3 tools/cf_waf.py`, then `--apply`; bucket CORS: `tools/r2-cors.json` (`wrangler r2 bucket cors set`)
- [ ] 2.4 Remove workers.dev from the Authorized redirect URIs of the Google OAuth client and from the Turnstile widget hostnames
