## 1. Код

- [x] 1.1 `wrangler.jsonc`: `workers_dev: false`, `preview_urls: false`, `API_LIMIT`
- [x] 1.2 `worker/index.js`: общий лимит, ключ IPv4/IPv6 /64 у всех лимитов, кэш `/api/config`; `worker/feedback.js`: кэш сводки
- [x] 1.3 `worker/usage-alert.js`: каждый час, окна 24 ч и 1 ч, пауза между письмами
- [x] 1.4 `cloudflare/waf-rate-limit.json`, `tools/cf_waf.py` (рамки правила), `tools/load_check.py`
- [x] 1.5 Ссылки на workers.dev: `tools/r2-cors.json`, `README.ru.md`, `PUBLIC_LAUNCH_PLAN.md`, проверка `CATALOG_PUSH_URL` в Apps Script
- [x] 1.6 Тесты: `test_rate_limits.py`, `test_waf_rule.py`, `test_usage_alert.py`, `test_catalog_push.py`

## 2. После мержа (владелец)

- [ ] 2.1 Script Properties: `CATALOG_PUSH_URL` = `https://poke.zifter.dev` (не workers.dev)
- [ ] 2.2 `make pwa`; проверить, что `https://pokedex.pokemon-collection.workers.dev/api/health` больше не отвечает Worker
- [ ] 2.3 `python3 tools/cf_waf.py`, затем `--apply`; CORS бакета: `tools/r2-cors.json` (`wrangler r2 bucket cors set`)
- [ ] 2.4 Убрать workers.dev из Authorized redirect URIs OAuth-клиента Google и из имён хостов виджета Turnstile
