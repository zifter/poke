// Interface theme: "Auto" (as the system), "Light", "Dark". Palettes — web/theme.css.
// The choice is stored in localStorage (the inline <script data-theme-boot> in the <head> of each page reads it before the first render —
// no flash of the light theme) and goes to the shared settings if they are synced.
export const THEMES = ['auto', 'light', 'dark'];
export const THEME_KEY = 'theme';
// The color of the browser and PWA status bar (meta theme-color) is the header background in each theme.
export const THEME_COLORS = { light: '#ffffff', dark: '#1b1e21' };

export const normalizeTheme = value => THEMES.includes(value) ? value : 'auto';

/** The resulting theme: the user's choice, and for "Auto" — the system one (prefers-color-scheme). */
export const resolveTheme = (pref, systemDark) => {
  const p = normalizeTheme(pref);
  return p === 'auto' ? (systemDark ? 'dark' : 'light') : p;
};

export function readTheme(storage = globalThis.localStorage) {
  try { return normalizeTheme(storage?.getItem(THEME_KEY)); } catch { return 'auto'; }
}

/** Apply and remember the choice: data-theme on <html> and the meta theme-color. "Auto" removes data-theme. */
export function applyTheme(pref, { doc = globalThis.document, storage = globalThis.localStorage } = {}) {
  const p = normalizeTheme(pref);
  try { if (p === 'auto') storage.removeItem(THEME_KEY); else storage.setItem(THEME_KEY, p); } catch { /* private mode */ }
  const root = doc.documentElement;
  if (p === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', p);
  doc.querySelectorAll('meta[name=theme-color]').forEach(meta => {
    const scheme = p !== 'auto' ? p : (meta.getAttribute('media') || '').includes('dark') ? 'dark' : 'light';
    meta.setAttribute('content', THEME_COLORS[scheme]);
  });
  return p;
}
