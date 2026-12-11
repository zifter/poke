## 1. Tokens

- [x] 1.1 `web/theme.css`: light and dark palettes; `index.html`, `gallery.css`, `promo.css`, `shared.html` — on tokens
- [x] 1.2 Landing pages, "For rights holders", `/about` from `tools/build_landing.py` include the theme

## 2. Choosing the theme

- [x] 2.1 `web/theme.js`; "Auto / Light / Dark" in settings; shared settings (`theme`)
- [x] 2.2 `<script data-theme-boot>` in `<head>`, hash in the CSP; `color-scheme`, two `meta theme-color`
- [x] 2.3 Strings in all dictionaries; `theme.css`, `theme.js` in the shell, cache version

## 3. Verification

- [x] 3.1 `tools/test_theme.py`: palettes, pages, `theme.js`, the inline script, the first frame and the switch in Chrome
- [x] 3.2 axe and Lighthouse contrast in both themes; screenshots for the owner
