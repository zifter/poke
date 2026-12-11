## 1. Code

- [x] 1.1 Feedback dialog, buttons on the home page and in settings, ru/en dictionaries
- [x] 1.2 Worker and DO `Feedback`: intake, summary, texts by token, limit
- [x] 1.3 `tools/feedback_report.py`, test `tools/test_feedback.py`

## 2. Owner and release

- [ ] 2.1 `npx wrangler@4 secret put ADMIN_TOKEN` (a long random string; needed only to read texts)
- [ ] 2.2 Deploy once approved (`make pwa`): migration `feedback-v1` creates the DO class
- [ ] 2.3 Privacy policy (stage 2): feedback without personal data
