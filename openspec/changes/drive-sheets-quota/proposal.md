# Proposal

## Why

The Google Sheets API quota is 300 reads per minute for the whole project. Right now every Drive sync makes two reads
(sheet metadata and data), and the client syncs on every start and every "network is back" event, even without
edits. The response always contains the whole log (Activity), which grows forever. With thousands of users the evening peak
will hit the quota, and a big response burns Worker CPU (10 ms on the free tier; we are not enabling Paid).

## What Changes

- The DO remembers the sheets' `sheetId`: a sync without edits is one read. A 400 error (sheet deleted or renamed by hand)
  clears the remembered ids and retries the sync once.
- Optional request field `activitySince`: the server returns log rows with `received_at` later than it (with a
  10-minute margin) and all rows sent in this request; the response is marked `activityPartial`.
- Client: automatic Drive sync without edits — at most once every 5 minutes; the button and edits — always. The log is requested as a tail.

## Capabilities

### Modified Capabilities

- `google-drive-collection` — fewer Sheets API calls and a partial log.

## Impact

`worker/google-collection.js`, `web/net.js`; tests `tools/test_drive_oauth.py`, `tools/test_drive_sync.py`. Requesting
a higher Sheets API quota is an owner action in the Google Cloud Console (free).

## Compatibility

The new field is optional: the old PWA does not send it and gets the whole log; the new PWA with the old Worker gets the whole log
and merges it the same way. IndexedDB (only new keys `meta.driveSyncAt`, `meta.driveActivitySince`) and the sheet do not change.
