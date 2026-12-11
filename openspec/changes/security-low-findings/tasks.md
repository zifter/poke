## 1. Код

- [x] 1.1 Заголовки ответов Worker (`secured`), HSTS в `web/_headers`
- [x] 1.2 Пределы ссылок и обменов в DO, `drive.shareLimit` во всех языках
- [x] 1.3 Отметка отзыва и проверка перед выдачей из кэша края
- [x] 1.4 Телеметрия: сигнал приватности, коды ошибок, без Web Analytics; CSP без его хостов; SW v101
- [x] 1.5 `.clasp.json` → `.gitignore`, `.clasp.json.example`, `make clasp-config`
- [x] 1.6 `tools/test_worker_hardening.py`, `tools/test_headers.py`

## 2. После мержа (владелец)

- [ ] 2.1 `make pwa` из текущего main
- [ ] 2.2 В своей рабочей копии после `git pull` — `make push` (восстановит `.clasp.json`) или `make clasp-config`
- [ ] 2.3 По желанию: выключить Web Analytics для сайта в панели Cloudflare (скрипт больше не грузится)
