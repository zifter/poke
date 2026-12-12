## 1. Code

- [x] 1.1 Worker response headers (`secured`), HSTS in `web/_headers`
- [x] 1.2 DO link and trade limits, `drive.shareLimit` in every language
- [x] 1.3 Revoke marker and the check before serving from the edge cache
- [x] 1.4 Telemetry: privacy signal, error codes; Web Analytics beacon kept, CSP by exact path
- [x] 1.5 `.clasp.json` -> `.gitignore`, `.clasp.json.example`, `make clasp-config`
- [x] 1.6 `tools/test_worker_hardening.py`, `tools/test_headers.py`

## 2. After merge (owner)

- [ ] 2.1 `make pwa` from the current main
- [ ] 2.2 In your own checkout after `git pull`: `make push` (restores `.clasp.json`) or `make clasp-config`
