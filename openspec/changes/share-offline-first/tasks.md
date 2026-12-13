## 1. Implementation

- [x] 1.1 Render Send a link and My links from local state; keep the last known list in `shareListCache`.
- [x] 1.2 Localized no-connection message with Retry for create, list, revoke and reissue.
- [x] 1.3 One automatic retry of a create that failed with a network error, checked against the link list first.

## 2. Verification

- [x] 2.1 Chrome tests: no request when Send a link opens, offline list with the note, Retry paths without duplicates.
