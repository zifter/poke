# Proposal

## Why

There is no dark theme: neither `prefers-color-scheme` nor tokens — colors are hardcoded in `web/index.html`, `gallery.css`, `promo.css`
and inline page styles. In the evening and with a dark system theme the app glares white, and the PWA status bar
does not match the system. The owner's task: a dark theme for the app and the public pages.

## What Changes

- Colors are tokens in one file `web/theme.css`: a light palette (the existing DESIGN.md values) and a dark one.
  It is included by the app, the `/<code>/` landing pages, "For rights holders", `/about`, the `/shared` view page.
  Hardcoded colors remain only where things are dark in any theme: the camera, the full-screen viewer, binder pages.
- "Auto" mode (default) follows the system (`prefers-color-scheme`). Settings offer "Auto / Light / Dark"
  (`web/theme.js`): the choice is stored in `localStorage.theme` and goes to the shared settings (optional `theme` field;
  old records without it do not touch the choice on the device).
- No flash: an inline script `<script data-theme-boot>` in the `<head>` of each page, before the styles, sets
  `data-theme` on `<html>`; its hash is in the CSP in `web/_headers`. `color-scheme` and two `meta theme-color` (light and dark
  by `media`); a chosen theme rewrites both.
- Text contrast is WCAG AA in both themes (axe, Lighthouse). Card images do not change; backgrounds, borders and shadows
  get their own values in the dark palette.
- Switch labels are in all 9 dictionaries. `theme.css`, `theme.js` are in the service worker shell; the cache version is bumped.

## Non-goals

- Dark variants of card images, the app icon and Open Graph images.
- The color in `manifest.webmanifest`: the manifest has no per-theme color (`theme_color`/`background_color` is one value);
  it stays light, and at runtime the status bar color comes from `meta theme-color`.
- The privacy policy — system theme only (`prefers-color-scheme`), without the script and `theme.css`.
