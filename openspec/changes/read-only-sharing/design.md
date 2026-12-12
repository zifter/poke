## Decisions

Show the scope, audience, supported expiry, optional name and creation action together. Use a placeholder with an accessible name. Keep confirmation for destructive actions and require explicit consent for offline image downloads.

Render the gallery directly on public links. Preserve short and legacy URLs, QR codes, cached views, expiry and revocation. Retire submission, inbox access, telemetry and the dedicated challenge configuration. Leave historical records in place.

## Rollout

Release Apps Script and the Worker before the new shell. Older clients may still show retired controls until they update. Their submissions will fail without changing stored data.
