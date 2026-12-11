# Proposal

## Why

The only WAF Rate limiting rule of the free tier currently counts all `/api/*` and blocks an IP for 10 s after
100 requests in 10 s. An app start makes up to ~15 `/api` requests (catalog, ranks, config, events, Drive session,
sync). A school, an office or a mobile carrier with CGNAT behind one address hits the threshold at just 7–10
simultaneous starts (PUBLIC_LAUNCH_PLAN.md, section 1.6). The owner approved relaxing or narrowing the rule before stage 2.

## What Changes

- The rule is stored in the repository (`cloudflare/waf-rate-limit.json`) and applied by the script `tools/cf_waf.py --apply`
  (the token and zone ID are environment variables, not in the repository).
- Narrowing: cacheable read requests `/api/catalog`, `/api/price-ranks`, `/api/config`, `/api/health` are not counted
  — every start makes them, and the Worker serves them from the Cache API and R2. Drive, links, trades, events, feedback
  and photos are counted. Only the `poke.zifter.dev` and `cards.zifter.dev` hosts.
- Relaxing: a threshold of 200 requests per 10 s per IP (was 100). The window and block are 10 s (the only Free option).
- `tools/load_check.py` checks the rule on a counted path.

## Capabilities

### Modified Capabilities

- `collection-sharing` — protecting `/api` from flooding.

## Impact

`cloudflare/waf-rate-limit.json`, `tools/cf_waf.py`, `tools/test_waf_rule.py`, `tools/load_check.py`. The Worker and PWA code
does not change. Free.

## Risks

The rule does not protect the 100k Worker invocations per day quota from a persistent script, either now or after the change
(even 100 per 10 s with a 10 s block allows up to ~430k per day from one IP); it dampens bursts. The quota is protected by
the edge cache, the limits in the Worker and DO, Turnstile and an alert at 60k invocations per day. A flood of cacheable paths is no longer
blocked by the WAF — it costs one Worker invocation without calling Apps Script or the DO.

## Compatibility

Installed PWAs notice nothing. Rollback — the previous rule via `tools/cf_waf.py` with the previous parameters or in the dashboard.
