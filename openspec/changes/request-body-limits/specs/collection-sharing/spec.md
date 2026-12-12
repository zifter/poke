## ADDED Requirements

### Requirement: The request body is limited before parsing

The Worker SHALL refuse a body over the path's limit with 413 without buffering it whole: at once by the declared length,
and without a length by stopping the stream at the limit. Parsing the body and calls to Durable Objects, Apps Script and
Turnstile SHALL happen only after the size check. Offline the client sends no requests; nothing changes.

#### Scenario: A stream without length over the limit

- **WHEN** `/api/feedback` receives a body without `Content-Length` longer than 8 KB
- **THEN** reading stops right past the limit, the stream is cancelled, the answer is 413 and the Durable Object is not called
