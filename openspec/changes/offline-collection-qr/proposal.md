# Proposal

## Why

At a meetup or a card shop there is often no signal. Collectors still want to see each other's cards. A share link
needs the network on both phones and an account on the sender's. The research (offline sharing, December 2026) found
that QR is the only transport that works phone to phone without any network on both Chrome Android and Safari iOS. Web
Bluetooth cannot advertise, Web NFC is Android-only and tag-only, and WebRTC still needs a shared network.

## What Changes

- **"Without internet" block in the share dialog**, available to guests and offline:
  - "Show my cards as QR".
  - "Scan a friend's QR".
  - The list of saved friends' collections.
- **Sender**: the whole collection or selected cards (the gallery picker) and an optional title. The result is shown
  as an animated QR code: a loop of small plain frames (QR v9-v10, level L, about 6.7 frames per second). Full screen
  and a wake lock keep it readable.
- **Snapshot format** (`web/snapshot.js`, format 1):
  - It carries card ids (`<set id>-<number>`), variants and quantities, an optional title (at most 60 bytes) and the day.
  - Prices, notes, the wishlist, purchase data, email and account ids are never included.
  - Rows are grouped by set, with numbers delta-coded, and compressed with deflate-raw (`CompressionStream`). If that
    is unavailable, the body is stored uncompressed.
  - A newer format is refused with an "update the app" message.
- **Transfer** (`web/qr-transfer.js`):
  - The message is cut into 180-byte fragments. Frames 0..K-1 carry the fragments as they are; every later frame
    carries the XOR of a pseudo-random subset (a random linear fountain code over GF(2)).
  - The receiver rebuilds the message from any K independent frames, in any order, by Gaussian elimination, and checks
    it with CRC-32.
  - Frames are base45 text (RFC 9285) in the QR alphanumeric mode, with the prefix `PC1:`.
  - A 448-card collection is about 0.9 KB, which is 4-6 frames.
- **Receiver**:
  - It scans with the camera screen (`web/camera.js`). Detection uses `BarcodeDetector` where the browser has it
    (Chrome Android), otherwise the vendored jsQR 1.4.0 (`web/vendor/jsQR.js`, Apache-2.0, loaded only when needed and
    cached for offline).
  - It shows progress, then a read-only preview built from the receiver's own catalog and image cache. A card the
    receiver's catalog does not know yet keeps its id.
  - The preview can be saved under a name in IndexedDB `meta` (`friendCollections`). That is separate from the user's
    collection and never synced. Saved collections can be opened again offline or deleted.
- **Images for offline** (optional, online only): cache the images of the cards in a received collection, or of a whole
  set, through the service worker image cache. Cached images are skipped.
- `web/qr.js` gains the alphanumeric mode and a plain renderer; `tools/qr_decode.py` reads the alphanumeric mode.
- Strings in all 9 languages; `sw.js` v109 caches the new modules and jsQR.

## Non-goals

- Gifting or moving cards between collections (dropped by the owner).
- Live updates of a received collection, or revoking a scanned copy: it is a snapshot, like a screenshot.
- Trade requests offline (they need the online share link).

## Impact

- Storage: one new `meta` key; no store, protocol or sheet change.
- Deploy: PWA only (`make pwa`).
