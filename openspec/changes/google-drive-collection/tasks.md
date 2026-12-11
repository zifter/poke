## 1. Implementation

- [x] 1.1 Connect OAuth and the personal Google file.
- [x] 1.2 Add sync and a compatible migration from guest mode and Apps Script.

## 2. Verification

- [x] 2.1 Check old data, a lost response, an account switch, and run `make test`.
- [x] 2.2 Set up Google OAuth, publish the Worker and PWA. Check the public catalog and that the new route is protected without a session.
- [x] 2.3 Migrate the owner's collection. On a new Google account check creating the personal spreadsheet, saving a card and accessing it after signing in from a second device. The owner confirmed the scenario passed on 2026-12-02.
- [ ] 2.4 Before turning off the old API, check the migration of previously installed clients from the old sync.

PWA v56 and OAuth in the In production status. The personal sync route without a session answers 401, starting OAuth from a foreign origin answers 403. The public catalog answers without sign-in.

The owner signed in with Google. Data from the old spreadsheet was migrated to the Drive spreadsheet created for them. All collection rows, binders and log entries were reconciled. A full reconciliation by identifiers found no differences.
