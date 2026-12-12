## ADDED Requirements

### Requirement: Telemetry without error text, beacon only by exact path

Under a privacy signal (GPC or DNT) the client SHALL NOT send events or errors, SHALL NOT install error handlers and
SHALL NOT load the Web Analytics beacon. Errors SHALL be sent as codes (error type, file, line) without the message
text; the server SHALL store codes only. The CSP SHALL allow the beacon only by its exact script path and reporting
endpoint. Offline no report is sent, as before.

#### Scenario: Privacy signal on

- **WHEN** Global Privacy Control is on in the browser
- **THEN** the app installs no error handlers, loads no beacon and sends no `/api/event`
