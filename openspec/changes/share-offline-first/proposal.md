## Why

On weak mobile data, Send a link showed only a raw "Failed to fetch": the screen loaded the link list from the server before it showed the form, although the form needs nothing from that list. Only creating, revoking and reissuing a link need the server.

## What Changes

- Send a link opens at once from local state, online or offline, with no network request; the chooser no longer disables it offline. Only Create link goes to the server.
- My links shows the last known list from the device at once and refreshes it in the background; a failed refresh adds a short "may be outdated" note with Retry.
- A dropped connection on create, list, revoke or reissue shows a localized "No connection. Try again." with Retry instead of a raw browser error. A failed create keeps the form; a retry after a created link never creates a second one.
- This supersedes the "creation is disabled" part of the Offline collector scenario in `simplify-share-dialog`.

## Impact

- `web/sharing.js`; new meta key `shareListCache` (additive); i18n keys `share.noConnection`, `share.outdated` replace the unused `share.offlineLinks`.
