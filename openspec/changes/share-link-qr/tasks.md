## 1. Code

- [x] 1.1 `web/qr.js`: QR encoder (byte mode, versions 1-40, L/M/Q/H, masks) and the styled share SVG (level H, centre mark)
- [x] 1.2 Share dialog: "QR code" on listed and new links, the QR view (title, note, full screen, Save image, Back)
- [x] 1.3 Offline link cache in `meta` (`shareLinkCache`), pruned by the backend list and on revoke; offline list with QR
- [x] 1.4 `--qr-*` tokens in both palettes, 9 languages, `sw.js` caches `qr.js` (v108)
- [x] 1.5 Tests: `tools/test_share_qr.py` (encoder against `tools/qr_decode.py` and zxing-cpp; Chrome: decode the
  rendered and saved QR in both themes, expiry, offline, revoke)

## 2. After merge (owner)

- [ ] 2.1 `make pwa` from the current main
