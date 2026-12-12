## 1. Code

- [x] 1.1 `web/offline-share.js`: export the receiver (`scanFriendCollection`) and the Scan-mode block (`mountFriendScan`);
  the saved friends' list shared by both entries
- [x] 1.2 `web/app.js`: the "Friend's QR" Scan mode; the list refreshes when the preview closes
- [x] 1.3 `web/camera.js`: `openCamera(input, { onFriendQr })` looks for a `PC1:` frame and offers the receiver
- [x] 1.4 Strings in 9 languages, `sw.js` v111
- [x] 1.5 `tools/test_offline_share.py`: from the Scan screen — the mode, the card camera's offer, the receiver,
  the saved list in the mode

## 2. After merge (owner)

- [ ] 2.1 `make pwa` from the current main
