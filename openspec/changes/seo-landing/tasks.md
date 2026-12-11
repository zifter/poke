## 1. Лендинги

- [x] 1.1 `tools/build_landing.py`: `web/<код>/index.html`, `web/about.html`, `web/sitemap.xml`; `--check`
- [x] 1.2 `web/landing.js`, `web/about.js` (перенаправление), стили выбора языка
- [x] 1.3 `tools/make_og.py`: `og-<код>.jpg`
- [x] 1.4 `index.html` (description, canonical, og, noscript), manifest (description, lang)
- [x] 1.5 `tools/test_landing.py`; `test_promo.py`, `test_headers.py` под лендинги
- [x] 1.6 Lighthouse до и после (SEO, доступность)

## 2. После деплоя (владелец)

- [ ] 2.1 Google Search Console: ресурс-домен, проверка TXT-записью в DNS Cloudflare, отправить sitemap
- [ ] 2.2 Bing Webmaster Tools: импорт из Search Console, sitemap
