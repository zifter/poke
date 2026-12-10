## 1. Правило

- [x] 1.1 `cloudflare/waf-rate-limit.json`, `tools/cf_waf.py` (по умолчанию только показывает)
- [x] 1.2 `tools/test_waf_rule.py`: ограничения Free, порог, считаемые и несчитаемые пути и хосты
- [x] 1.3 `tools/load_check.py`: WAF на считаемом пути

## 2. После мержа (владелец)

- [ ] 2.1 `CLOUDFLARE_API_TOKEN=… CF_ZONE_ID=… python3 tools/cf_waf.py` — сверить текущее правило; затем `--apply`
- [ ] 2.2 `make load` — 300 запросов `/api/shared/…`: проходят ~200, остальные 429
