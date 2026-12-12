## ADDED Requirements

### Requirement: Photo checks before parsing the body

`/api/photo` SHALL check the body length, the format of the token from the `Authorization` header, the per-IP limit and
the token itself before parsing multipart. A bad token SHALL be remembered for 10 minutes without asking Apps Script
again. Offline, the photo is not sent (as before).

#### Scenario: A stream of requests with a bad token

- **WHEN** requests arrive with the same bad token
- **THEN** Apps Script is asked once per 10 minutes, the body is not parsed, the answer is 401
