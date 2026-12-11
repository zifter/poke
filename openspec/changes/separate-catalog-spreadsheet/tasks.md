## 1. Splitting the storage

- [x] 1.1 Add a migration of the five reference tabs and a copy check before switching.
- [x] 1.2 Redirect catalog reads and background jobs, keep calculations in the personal spreadsheet.

## 2. Verification and switching

- [x] 2.1 Check migrating old data with the existing cursors, a copy failure and push/pull compatibility. Run `make test`.
- [x] 2.2 Authorize Apps Script, publish the backend, run the migration and reconcile the new spreadsheet with the responses of the live API. The PWA does not need publishing because its files do not change.

Deploy @27. The new spreadsheet is private and has five reference tabs. The live API returned 21,013 unique cards, 181 sets and 130 booster price records. History was checked on `me4-12`; a request with a wrong token was rejected.
