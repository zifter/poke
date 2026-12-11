## 1. Landing pages

- [x] 1.1 `tools/build_landing.py`: `web/<code>/index.html`, `web/about.html`, `web/sitemap.xml`; `--check`
- [x] 1.2 `web/landing.js`, `web/about.js` (redirect), language picker styles
- [x] 1.3 `tools/make_og.py`: `og-<code>.jpg`
- [x] 1.4 `index.html` (description, canonical, og, noscript), manifest (description, lang)
- [x] 1.5 `tools/test_landing.py`; `test_promo.py`, `test_headers.py` adapted to landing pages
- [x] 1.6 Lighthouse before and after (SEO, accessibility)

## 2. After deploy (owner)

- [ ] 2.1 Google Search Console: a domain property, verification with a TXT record in Cloudflare DNS, submit the sitemap
- [ ] 2.2 Bing Webmaster Tools: import from Search Console, sitemap
