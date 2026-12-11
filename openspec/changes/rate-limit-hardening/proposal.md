# Proposal

## Why

Security review 2026-12-11 (medium finding): rate limits could be bypassed. The `*.workers.dev` address answered like
the primary one, but the zone's WAF rule does not apply to it; Worker limits counted the full IPv6 address (a client has a whole /64);
the WAF threshold of 200 per 10 s let one IP use up the daily 100k Worker invocations in about 85 minutes, and the alert
was checked once a day. `/api/config` and `/api/feedback/stats` invoked the Worker and DO on every request.

## What Changes

- `workers_dev: false` and `preview_urls: false`: the Worker answers only on `poke.zifter.dev` and `cards.zifter.dev`.
  workers.dev is removed from the code, the bucket CORS, the docs and the catalog push URL check (Apps Script).
- A shared Worker limit `API_LIMIT`: 240 requests per minute across all requests that invoke it (API, `/img/`,
  `run_worker_first` pages, static misses), except receiving the catalog snapshot from Apps Script. The key of all limits is
  the whole IPv4 or an IPv6 /64 network.
- WAF rule: 50 requests per 10 s per IP; `/api/*` is counted, except the `/api/catalog` and `/api/price-ranks` snapshots
  (`/api/config` and `/api/health` are no longer excluded). `/img/` is not counted: image domain misses arrive
  in bursts (the set list loads up to ~120 logos within seconds); they are limited by `IMG_LIMIT` in the Worker. `tools/cf_waf.py` does not apply a rule
  outside the bounds (threshold above 50, not Free, workers.dev in the expression).
- `/api/config` and `/api/feedback/stats` — from the data center Cache API (5 minutes).
- Invocation alert: every hour, 24 h (threshold 60k) and 1 h (threshold 10k) windows; an email at most once every 6 h.

## Numbers and normal operation

| Scenario | Requests counted by WAF per 10 s | Worker invocations per minute |
|---|---|---|
| A guest's first open | 1–2 (`/api/drive/session`) | 3–5 (+ catalog and ranks, not counted by WAF) |
| Drive sync | 1–3 | a few |
| Binder scan | `/api/photo` with training upload | a few to tens |
| Viewing `/shared` | 1–2 (`resolve`, `config`) | 2–3 + image misses |

The 50/10 s WAF threshold and the 240/min shared limit leave a margin of 10× or more for one person; 240/min handles
~40 people opening the app for the first time at once behind one IPv4 (CGNAT, a classroom). At 50 per 10 s one IP uses up the daily
quota in no less than ~5.5 h, and the hourly alert arrives after the very first hour.

## Non-goals

- The Workers Paid plan and WAF rules of paid plans.
- Moving data of guests who installed the PWA from the workers.dev address (a different site — the browser storage is not accessible from
  `poke.zifter.dev`; moving via an iframe, as for cards, is impossible because storage is partitioned by site).

## Capabilities

### Modified Capabilities

- `collection-sharing` — protecting the Worker from flooding.
- `launch-observability` — alert frequency.

## Impact

`wrangler.jsonc`, `worker/index.js`, `worker/edge.js`, `worker/feedback.js`, `worker/usage-alert.js`, `src/Code.js`,
`cloudflare/waf-rate-limit.json`, `tools/cf_waf.py`, `tools/r2-cors.json`, tests, `README.ru.md`, `PUBLIC_LAUNCH_PLAN.md`.

## Compatibility

IndexedDB, the protocol and sheets do not change. Installed PWAs on `poke` and `cards` notice nothing. PWAs installed
from `*.workers.dev` stop opening: their guest data stays in the browser but is not accessible to the app; the data of
Drive users is in their spreadsheet and available from `poke.zifter.dev` after signing in. The owner's decision is to close the address completely.
