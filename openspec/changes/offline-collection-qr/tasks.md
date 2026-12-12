## 1. Code

- [x] 1.1 `web/snapshot.js`: versioned compact snapshot (ids, variants, quantities, title, day), deflate-raw
- [x] 1.2 `web/qr-transfer.js`: base45 frames, CRC-32, random linear fountain code, GF(2) assembler
- [x] 1.3 `web/qr.js`: alphanumeric mode and the plain renderer; `tools/qr_decode.py` reads alphanumeric
- [x] 1.4 `web/camera.js`: QR scanning mode (BarcodeDetector, vendored jsQR 1.4.0 fallback)
- [x] 1.5 `web/offline-share.js`: sender (scope, title, animated QR, full screen), receiver (progress, preview), saved
  friends' collections in `meta`, image pre-cache per collection or per set
- [x] 1.6 Share dialog "Without internet" block (guests and offline too), 9 languages, `sw.js` v109
- [x] 1.7 Tests: `tools/test_offline_share.py` (codec round trip, base45 RFC 9285 vectors, 40% frame loss, 448-card
  payload, frames read by `tools/qr_decode.py` and zxing-cpp; Chrome end to end through a fake camera with dropped
  frames, with BarcodeDetector and jsQR)

## 2. After merge (owner)

- [ ] 2.1 `make pwa` from the current main
- [ ] 2.2 Try it on two real phones (Android Chrome and iPhone Safari) with no network
