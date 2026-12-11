## 1. Code

- [x] 1.1 `worker/usage-alert.js`: GraphQL for 24 h, threshold, an RFC 5322 email without dependencies
- [x] 1.2 Cron: check at 06:17 UTC; errors do not crash the Cron
- [x] 1.3 `tools/test_usage_alert.py`

## 2. After merge (owner)

- [ ] 2.1 Email Routing on the sender's domain; verify the recipient address (Destination addresses)
- [ ] 2.2 An Account Analytics: Read API token; `wrangler secret put` for `CF_ACCOUNT_ID`, `CF_ANALYTICS_TOKEN`, `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`
- [ ] 2.3 `make pwa`; check the email by temporarily setting `USAGE_ALERT_REQUESTS=1` (then remove it)
