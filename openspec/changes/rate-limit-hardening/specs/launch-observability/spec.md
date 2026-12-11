## ADDED Requirements

### Requirement: Hourly Worker invocation alert

Cron SHALL check Worker invocations every hour for 24 h (threshold 60k) and for the last hour (threshold 10k) and,
when exceeded, email the owner at most once every 6 h. An analytics or sending error SHALL NOT interfere with Cron.

#### Scenario: A spike within an hour

- **WHEN** the last hour had more than 10k invocations while the daily total is below 60k
- **THEN** the owner gets an email within the next hour, and a repeat no sooner than 6 h later
