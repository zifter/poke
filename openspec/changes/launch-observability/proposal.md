# Proposal

## Why

Before the public launch (stage 1, item 5 of the plan) the app has no security headers, `robots.txt` or `sitemap.xml`,
no client error reports, funnel events or availability checks. We are not enabling Workers Paid (owner's decision
2026-12-10), so telemetry must not noticeably consume the 100k Worker invocations per day.

## What Changes

- `web/_headers`: CSP (own modules, hashes of inline handlers, image hosts, Gemini, Apps Script, Turnstile,
  Web Analytics), `nosniff`, `Referrer-Policy` (`no-referrer` for `/shared`), `Permissions-Policy`, HSTS, COOP.
- `robots.txt` (`/api/`, `/img/`, `/shared` disallowed) and `sitemap.xml` on `poke.zifter.dev`.
- `web/telemetry.js`: errors (`error`, `unhandledrejection`, up to 5 distinct) and funnel events (up to 20, allowlist,
  numbers only) accumulate in memory and go out in one `sendBeacon` when leaving the page. URLs are trimmed to the file,
  emails are stripped. With `Do Not Track` / GPC, events are not collected.
- Worker `POST /api/event` → Workers Analytics Engine (`EVENTS`), errors also to Workers Logs; limit of 10 per minute per IP.
- Worker `GET /api/health` → 200/503 by R2 availability and catalog snapshot age — for a free external monitor.
- Cloudflare Web Analytics is enabled with the `WEB_ANALYTICS_TOKEN` token in `telemetry.js` (empty — disabled).

## Capabilities

### New Capabilities

- `launch-observability` — security headers, indexing, errors, events, availability.

## Impact

`web/_headers`, `web/robots.txt`, `web/sitemap.xml`, `web/telemetry.js`, `web/app.js`, `web/shared.js`, `web/sharing.js`,
`web/trade.js`, `web/sw.js` (v77), `worker/index.js`, `wrangler.jsonc`. Test `tools/test_headers.py`.

## Compatibility

IndexedDB, the protocol and sheets do not change. The privacy policy needs an addition (stage 2): anonymized events and errors.
