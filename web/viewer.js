// A full-screen card image viewer.
// A separate <dialog> in the top layer: it opens over the card dialog and "Basics" without closing them.
// Zoom is the browser's native gesture; closing: a tap, ✕, Escape/"Back", a swipe down.

import { t } from './i18n.js';

/** The high-resolution image URL for known hosts; otherwise the original URL. */
export function hiresOf(url) {
  if (!url) return '';
  const s = String(url);
  if (s.includes('images.pokemontcg.io/') && !/_hires\.png$/.test(s)) return s.replace(/\.png$/, '_hires.png');
  return s
    .replace(/\/small$/, '/large')
    .replace(/\/low\.(webp|png|jpg)$/, '/high.$1');
}

let dlg = null;

function build() {
  dlg = document.createElement('dialog');
  dlg.id = 'viewer';
  dlg.className = 'viewer';
  dlg.innerHTML = `<button type="button" class="viewer-close">✕</button>
    <figure class="viewer-stage"><img class="viewer-img" alt="" decoding="async">
      <figcaption class="viewer-cap"></figcaption></figure>`;
  document.body.append(dlg);
  const img = dlg.querySelector('.viewer-img');

  // A hires failure (offline and not cached) — the regular image; both fail — a caption.
  img.addEventListener('error', () => {
    const fallback = img.dataset.fallback;
    if (fallback && img.getAttribute('src') !== fallback) { img.src = fallback; return; }
    dlg.classList.add('failed');
  });
  img.addEventListener('load', () => dlg.classList.remove('failed'));

  dlg.querySelector('.viewer-close').addEventListener('click', e => { e.stopPropagation(); close(); });
  // A tap on the image or backdrop closes; when the screen is zoomed by a gesture — only ✕.
  dlg.addEventListener('click', () => { if (!zoomed()) close(); });
  // Escape and "Back" on Android close only the viewer (the card dialog under it stays).
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });

  let start = null, multi = false;
  dlg.addEventListener('touchstart', e => {
    if (e.touches.length > 1) { multi = true; start = null; return; }
    if (!multi) start = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  }, { passive: true });
  dlg.addEventListener('touchmove', e => {
    if (!start || multi || zoomed()) return;
    const dy = e.touches[0].clientY - start.y;
    img.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
    dlg.style.setProperty('--viewer-fade', String(Math.max(0.35, 1 - dy / 400)));
  }, { passive: true });
  dlg.addEventListener('touchend', e => {
    if (e.touches.length) return;
    const s = start; start = null;
    const wasMulti = multi; multi = false;
    img.style.transform = ''; dlg.style.removeProperty('--viewer-fade');
    if (!s || wasMulti || zoomed()) return;
    const t = e.changedTouches[0], dy = t.clientY - s.y, dx = Math.abs(t.clientX - s.x);
    if (dy > 90 && dy > dx * 1.5) { e.preventDefault(); close(); }
  });
  dlg.addEventListener('touchcancel', () => { start = null; multi = false; img.style.transform = ''; });
}

const zoomed = () => !!(window.visualViewport && window.visualViewport.scale > 1.05);

/**
 * Open an image full screen.
 * @param {string} src the URL (usually hires)
 * @param {{fallback?: string, caption?: string}} [opts] a fallback URL and a caption
 */
export function openViewer(src, { fallback = '', caption = '' } = {}) {
  if (!src && !fallback) return;
  if (!dlg) build();
  const img = dlg.querySelector('.viewer-img');
  dlg.classList.remove('failed');
  img.dataset.fallback = fallback && fallback !== src ? fallback : '';
  img.removeAttribute('src');
  img.src = src || fallback;
  dlg.querySelector('.viewer-cap').textContent = caption;
  // Labels are set on each open: the language may have changed after the dialog was created.
  dlg.setAttribute('aria-label', t('viewer.label'));
  dlg.querySelector('.viewer-close').setAttribute('aria-label', t('common.close'));
  dlg.querySelector('.viewer-stage').dataset.failed = t('viewer.failed');
  if (!dlg.open) dlg.showModal();
  dlg.querySelector('.viewer-close').focus({ preventScroll: true });
}

export function closeViewer() { close(); }
function close() { if (dlg && dlg.open) dlg.close(); }
