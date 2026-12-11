## 1. Rule

- [x] 1.1 `cloudflare/waf-rate-limit.json`, `tools/cf_waf.py` (only shows by default)
- [x] 1.2 `tools/test_waf_rule.py`: Free limits, threshold, counted and uncounted paths and hosts
- [x] 1.3 `tools/load_check.py`: WAF on a counted path

## 2. After merge (owner)

- [ ] 2.1 `CLOUDFLARE_API_TOKEN=… CF_ZONE_ID=… python3 tools/cf_waf.py` — compare with the current rule; then `--apply`
- [ ] 2.2 `make load` — 300 `/api/shared/…` requests: ~200 pass, the rest get 429
