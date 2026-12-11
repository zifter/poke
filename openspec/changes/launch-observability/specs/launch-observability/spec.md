## ADDED Requirements

### Requirement: Security headers

Static pages SHALL be served with a CSP that forbids inline scripts except handlers listed by hash,
and with the `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` headers.

#### Scenario: Injected script

- **WHEN** an inline `<script>` or handler that is not in the hash list gets into the page
- **THEN** the browser does not run it

#### Scenario: Normal operation

- **WHEN** the user opens the app, the "About" page or a `/shared` link
- **THEN** there are no CSP violations

### Requirement: Anonymized errors and events

The client SHALL send errors and funnel events in at most one request per page exit, without collection contents,
URLs with parameters or emails. The server SHALL accept only allowlisted events with numeric properties.

#### Scenario: An error in the app

- **WHEN** an unhandled error happens in the app
- **THEN** on leaving the page its text without URL parameters and the file name go to the server

#### Scenario: Do not track

- **WHEN** Do Not Track or Global Privacy Control is enabled in the browser
- **THEN** funnel events are not collected

### Requirement: Availability check

The Worker SHALL answer `/api/health` with 200 when R2 is available and the catalog snapshot is younger than 26 hours, otherwise 503.

#### Scenario: The catalog snapshot is stale

- **WHEN** Cron has not refreshed the catalog snapshot for more than a day
- **THEN** `/api/health` answers 503, and the external monitor sends an email
