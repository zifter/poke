# Proposal

## Why

The owner wants the very first launch on a phone to feel like opening the app, not a web page: the app's own ball mark opens up
and reveals the collection. It must stay a one-time moment that never slows the app down or gets in the way of returning users.

## What Changes

- A first-launch intro on phones: a glossy 3D ball built from the app's logo drops in and bounces, the button on its seam pulses
  and lights up, the halves split open with a light burst and sparkles, and the camera flies into the light, which dissolves into
  the app (~2.3 s). Tap anywhere skips it.
- Rendering: a hand-written WebGL shader (`web/intro-gl.js`, ray-traced analytic hemispheres, ~7 KB gzip, no library) in a worker
  on an OffscreenCanvas, so the app booting on the main thread cannot drop its frames; on the main thread where OffscreenCanvas
  is missing. Only on capable devices (4+ cores, 3+ GB, no data saver). Without WebGL, with a first frame later than 0.9 s or a
  median frame time above 24 ms in the first frames, an improved CSS 3D version plays instead (preserve-3d halves hinged at the
  back, specular highlight, glowing insides, sparkles; transform and opacity keyframes only).
- It plays once per device: a localStorage flag set before playing; storage that throws means it never plays. It does not play for
  existing users (the page is already controlled by the service worker), on desktop or wide screens, or on deep links (`?drive=`,
  `?moved=`, a hash); the view page `/shared` never loads it. `?intro` forces it for previews; `?intro=drop` forces the WebGL
  version, `?intro=css` the CSS version.
- The app boots underneath: a classic script first in `<body>` only inserts a fixed overlay; data loading is not delayed.
- `prefers-reduced-motion`: a still ball and a short fade. Light and dark themes via tokens (`--intro-*` in both palettes); the
  overlay is removed without layout shift.

## Non-goals

- Splash screens on later launches, sound, haptics, or any intro on the landing pages and the view page.

## Capabilities

### New Capabilities

- `first-launch-intro` — the one-time intro on phones.

## Impact

`web/intro.js` and `web/intro-gl.js` (new), one `<script>` in `web/index.html`, `--intro-*` tokens in `web/theme.css`,
`web/sw.js` (shell files, `v116`),
`tools/test_intro.py`. No storage, protocol or sheet changes.
