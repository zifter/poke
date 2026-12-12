# Proposal

## Why

The offline collection receiver (change `offline-collection-qr`) is only reachable from the share dialog, under
"Share collection → Without internet". A collector who wants to look at a friend's cards goes to Scan first, finds
only card modes there, and does not think of the share dialog. When they point the card camera at the friend's
animated QR, nothing happens.

## What Changes

- **Scan screen, "Friend's QR" mode** next to "Code and number", "Photo" and "List":
  - A big "Scan a friend's collection QR" button opens the same animated-QR receiver (`web/offline-share.js`).
  - A short note says where the friend finds "Show my cards as QR".
  - The saved friends' collections are listed under it (open, delete), the same list as in the share dialog.
  - The same read-only preview and "save as friend's collection"; back or closing the preview returns to this mode with
    the list refreshed.
- **The card photo camera notices a friend's collection QR**: while the viewfinder is open, it looks for a QR code about
  every 0.7 s (the same detector: `BarcodeDetector`, otherwise jsQR). On a frame with the `PC1:` prefix it shows
  "This is a friend's collection QR. Tap to receive it." A tap closes the card camera, switches Scan to the "Friend's
  QR" mode and opens the receiver. Other codes are ignored; the photo flow does not change.
- Works offline and for guests; nothing is stored except what the user saves, as before.
- Strings in all 9 languages; `sw.js` v111.

## Non-goals

- Showing my own cards as QR from the Scan screen (it stays in the share dialog).
- Reading QR codes from a gallery photo.

## Impact

- Storage, protocol, sheets: no change (the same `meta` key `friendCollections`).
- Deploy: PWA only (`make pwa`).
