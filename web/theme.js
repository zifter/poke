// Тема интерфейса: «Авто» (как в системе), «Светлая», «Тёмная». Палитры — web/theme.css.
// Выбор хранится в localStorage (его до первой отрисовки читает встроенный скрипт <script data-theme-boot> в <head>
// каждой страницы — без вспышки светлой темы) и уходит в общие настройки, если они синхронизируются.
export const THEMES = ['auto', 'light', 'dark'];
export const THEME_KEY = 'theme';
// Цвет строки состояния браузера и PWA (meta theme-color) — фон шапки в каждой теме.
export const THEME_COLORS = { light: '#ffffff', dark: '#1b1e21' };

export const normalizeTheme = value => THEMES.includes(value) ? value : 'auto';

/** Итоговая тема: выбор пользователя, а для «Авто» — системная (prefers-color-scheme). */
export const resolveTheme = (pref, systemDark) => {
  const p = normalizeTheme(pref);
  return p === 'auto' ? (systemDark ? 'dark' : 'light') : p;
};

export function readTheme(storage = globalThis.localStorage) {
  try { return normalizeTheme(storage?.getItem(THEME_KEY)); } catch { return 'auto'; }
}

/** Применить и запомнить выбор: data-theme на <html> и цвет meta theme-color. «Авто» снимает data-theme. */
export function applyTheme(pref, { doc = globalThis.document, storage = globalThis.localStorage } = {}) {
  const p = normalizeTheme(pref);
  try { if (p === 'auto') storage.removeItem(THEME_KEY); else storage.setItem(THEME_KEY, p); } catch { /* приватный режим */ }
  const root = doc.documentElement;
  if (p === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', p);
  doc.querySelectorAll('meta[name=theme-color]').forEach(meta => {
    const scheme = p !== 'auto' ? p : (meta.getAttribute('media') || '').includes('dark') ? 'dark' : 'light';
    meta.setAttribute('content', THEME_COLORS[scheme]);
  });
  return p;
}
