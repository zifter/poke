## 1. Code

- [x] 1.1 `worker/feedback.js`: `counters`, recount of the old database, text retention, caps on new answers
- [x] 1.2 Admin token: secret length, `sameSecret`, attempt limit
- [x] 1.3 `tools/test_feedback.py`: summary = full recount, migration, retention, caps

## 2. After merge (owner)

- [ ] 2.1 If `ADMIN_TOKEN` is shorter than 32 characters — `openssl rand -base64 32 | wrangler secret put ADMIN_TOKEN`
- [ ] 2.2 `make pwa`
