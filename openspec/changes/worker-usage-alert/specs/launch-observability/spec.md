## ADDED Requirements

### Requirement: Worker invocation alert

Once a day the Worker SHALL compare the number of its invocations over the past 24 h with a threshold (60,000 by default) and,
when exceeded, SHALL email the owner via Cloudflare Email Routing and write a line to Workers Logs.
An analytics or sending failure SHALL NOT interfere with other Cron tasks.

#### Scenario: Threshold exceeded

- **WHEN** the Worker was invoked 65,000 times in 24 h
- **THEN** one email with the invocation count and the threshold arrives at the `ALERT_EMAIL_TO` address

#### Scenario: A normal day

- **WHEN** invocations are below the threshold
- **THEN** there is no email

#### Scenario: Analytics unavailable

- **WHEN** the GraphQL API answers with an error
- **THEN** `analytics-unavailable` appears in Workers Logs, and the catalog snapshot and route migration run as usual
