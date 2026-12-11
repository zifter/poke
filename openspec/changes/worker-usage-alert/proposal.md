# Proposal

## Why

The Workers free tier is 100k invocations per day; after that the Worker answers with error 1027 until the end of the UTC day.
The signal for Workers Paid is more than 60k per day (PUBLIC_LAUNCH_PLAN.md, section 1.6). Right now nobody finds out about it.
Native Cloudflare usage notifications (Usage Based Billing) are available only from the Pro plan, budget alerts —
only for paid usage. The owner approved an alert using free Cloudflare tools before stage 2.

## What Changes

- The existing hourly Cron once a day (06:17 UTC) asks the GraphQL Analytics API for the total invocations and errors
  of the `pokedex` Worker over the past 24 h (`workersInvocationsAdaptive`).
- Above the threshold (60,000, variable `USAGE_ALERT_REQUESTS`) → an email via Cloudflare Email Routing (the
  `send_email` binding, free) to the owner's verified address and a `usage_alert` line in Workers Logs.
- Worker secrets: `CF_ACCOUNT_ID`, `CF_ANALYTICS_TOKEN` (Account Analytics: Read), `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`.
  Without them the check is off; addresses and IDs do not get into the repository.

## Capabilities

### Modified Capabilities

- `launch-observability` — alerts.

## Impact

`worker/usage-alert.js`, `worker/index.js` (Cron), `wrangler.jsonc` (`send_email`), `.dev.vars.example`, `AGENTS.md`,
test `tools/test_usage_alert.py`. Free: one GraphQL request per day, an email only when exceeded.
No new cron needed. The PWA, protocol and storage do not change.

## Compatibility

Nothing happens until the secrets are set. Before a deploy with the `send_email` binding, Email Routing must be enabled
on the sender's domain and the recipient address verified. Rollback — delete the secrets.
