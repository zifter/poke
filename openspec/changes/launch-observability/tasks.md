## 1. Code

- [x] 1.1 `_headers`, `robots.txt`, `sitemap.xml`
- [x] 1.2 `telemetry.js`, funnel events in the app, `/shared`, "Share", trades
- [x] 1.3 `/api/event` → Analytics Engine and Workers Logs, `/api/health`
- [x] 1.4 `tools/test_headers.py`

## 2. Owner (free)

- [ ] 2.1 Cloudflare → Web Analytics → add the site `poke.zifter.dev` (and `cards.zifter.dev`), the token goes into `WEB_ANALYTICS_TOKEN`
- [ ] 2.2 Availability monitor (UptimeRobot or Better Stack, free): `https://poke.zifter.dev/api/health` and `/`, every 5 minutes, email to the project address
- [ ] 2.3 Cloudflare → Notifications: budget and Workers notifications available on the free tier
- [ ] 2.4 Google Search Console: verify `poke.zifter.dev`, submit `sitemap.xml`
- [ ] 2.5 Deploy once approved (`make pwa`), check the headers with `curl -sI https://poke.zifter.dev/`
