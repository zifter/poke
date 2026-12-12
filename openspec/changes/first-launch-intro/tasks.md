## 1. First-launch intro

- [x] 1.1 `web/intro.js`: `introMode()` gate (flag, service worker, phone, deep links, `?intro`), overlay, CSS keyframes, tap to skip
- [x] 1.2 `web/index.html`: the script first in `<body>`; `--intro-glow` token in both palettes; `web/sw.js` shell file, `v111`
- [x] 1.3 Tests: `tools/test_intro.py` (flag logic in Node, static checks, phone emulation in Chrome)
- [x] 1.4 3D rework: `web/intro-gl.js` (WebGL in a worker, the drop entry chosen by the owner), CSS 3D fallback, frame-time check
- [ ] 1.5 Release: `make pwa` (after merge, at the owner's call)
