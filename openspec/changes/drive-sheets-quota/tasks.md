## 1. Server

- [x] 1.1 Sheets' `sheetId` in DO storage, reset and retry on 400, deletion on disconnect
- [x] 1.2 `activitySince` → log tail + confirmation of sent rows, `activityPartial`

## 2. Client

- [x] 2.1 Automatic Drive sync without edits at most once every 5 minutes
- [x] 2.2 `activitySince` from the last server response

## 3. Owner

- [ ] 3.1 Request a higher Sheets API quota (Read/Write requests per minute) in the Google Cloud Console
- [ ] 3.2 Deploy once approved (`make pwa`)
