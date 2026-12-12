# Proposal

## Why

A share link is long and hard to pass on in person: at a meetup or a card shop the easiest way is to hold up the phone
and let the other person scan it. Copying the link and sending it through a messenger needs both people to know each
other's contacts.

## What Changes

- **"QR code" action** next to "Copy" on every listed link and on a just created or reissued link. It replaces the panel
  content (like the card picker) with a large QR code of the full share URL, the link title under it and a note that
  anyone who scans it sees the shared cards. "Back" restores the panel.
- **The code holds only the share URL** (with the `#` fragment that identifies the link), nothing else.
- **Encoded on the device**: `web/qr.js`, a small QR encoder written for this project (byte mode, versions 1-40, levels
  L/M/Q/H, automatic mask). No third-party service, no network call, no new dependency; it is AGPL like the rest of the code.
- **Style**: level H (30% recovery), so the app's own ball mark (the header brand mark, not official artwork) sits on a
  white pad in the centre, about 22% of the code width. Rounded dark modules, brand-red finder eyes, always dark on
  white with a 4-module quiet zone in both themes (new `--qr-dark`, `--qr-light`, `--qr-eye` tokens with the same values
  in both palettes).
- **Full screen**: a white overlay with the code as large as the screen allows, real full screen where the browser
  supports it, a hint to turn up the brightness, and a screen wake lock while it is shown.
- **Save image**: the same styled code as a PNG (12 px per module).
- **Offline**: the URL of every link used on this device (created, copied or shown as a QR) is kept in IndexedDB `meta`
  (`shareLinkCache`, bound to the Drive account or the legacy sync URL). Offline, or when the backend is unreachable,
  the share dialog lists those links with Copy and QR code and says that a link revoked on another device still shows
  until the device is back online.
- **Expiry and revoke**: an expired link has no QR button. Revoking a link removes it from the cache at once; a link that
  disappears from the backend list (revoked or reissued elsewhere) leaves the cache on the next online refresh.
- Strings in all 9 languages; `sw.js` caches `qr.js` (cache version bump).

## Non-goals

- Scanning share QR codes inside the app (any phone camera opens the URL).
- Offline view-only sharing of a collection without the network (researched separately).

## Impact

- Storage: one new `meta` key; no store, sheet or protocol change.
- Deploy: PWA only (`make pwa`).
