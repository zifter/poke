// The list of interface languages and choosing a language from the browser languages — without dictionaries, so that light pages
// (the /about redirect, landing pages) do not load the app texts. Dictionaries — web/i18n/<code>.js, t() — web/i18n.js.
// A new language: a line here and a dictionary file; the landing page and sitemap — tools/build_landing.py.

/*
 * name — the name in the language itself (the switch label), locale — the Intl locale (money, dates, plural forms),
 * reviewed: false — a machine translation not yet reviewed by a native speaker (settings show "beta translation").
 */
export const LANG_INFO = {
  en: { name: 'English', locale: 'en-GB', reviewed: true },
  de: { name: 'Deutsch', locale: 'de-DE', reviewed: false },
  fr: { name: 'Français', locale: 'fr-FR', reviewed: false },
  it: { name: 'Italiano', locale: 'it-IT', reviewed: false },
  es: { name: 'Español', locale: 'es-ES', reviewed: false },
  pl: { name: 'Polski', locale: 'pl-PL', reviewed: false },
  el: { name: 'Ελληνικά', locale: 'el-GR', reviewed: false },
  // Portuguese is the Brazilian variant (owner's decision: PT-BR); the pt code also covers pt-PT in the browser.
  pt: { name: 'Português (Brasil)', locale: 'pt-BR', reviewed: false },
  ru: { name: 'Русский', locale: 'ru-RU', reviewed: true },
};

export const LANGS = Object.keys(LANG_INFO);

/**
 * The interface language from the browser's language list (navigator.languages): the first one in LANGS by primary
 * subtag (de-AT → de, pt-PT → pt). Nothing matches — English.
 */
export function detectLang(list) {
  const prefs = list || (typeof navigator !== 'undefined' ? navigator.languages?.length ? navigator.languages : [navigator.language] : []);
  for (const tag of prefs) {
    const code = String(tag || '').toLowerCase().split(/[-_]/)[0];
    if (LANGS.includes(code)) return code;
  }
  return 'en';
}
