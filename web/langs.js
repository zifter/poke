// Список языков интерфейса и выбор языка по языкам браузера — без словарей, чтобы лёгкие страницы
// (перенаправление /about, лендинги) не грузили тексты приложения. Словари — web/i18n/<код>.js, t() — web/i18n.js.
// Новый язык: строка здесь и файл словаря; лендинг и sitemap — tools/build_landing.py.

/*
 * name — название на самом языке (подпись переключателя), locale — локаль Intl (деньги, даты, формы числа),
 * reviewed: false — перевод автоматический, носитель его ещё не проверил (настройки показывают «перевод в бета-версии»).
 */
export const LANG_INFO = {
  en: { name: 'English', locale: 'en-GB', reviewed: true },
  de: { name: 'Deutsch', locale: 'de-DE', reviewed: false },
  fr: { name: 'Français', locale: 'fr-FR', reviewed: false },
  it: { name: 'Italiano', locale: 'it-IT', reviewed: false },
  es: { name: 'Español', locale: 'es-ES', reviewed: false },
  pl: { name: 'Polski', locale: 'pl-PL', reviewed: false },
  el: { name: 'Ελληνικά', locale: 'el-GR', reviewed: false },
  // Португальский — бразильский вариант (решение владельца: PT-BR); код pt покрывает и pt-PT в браузере.
  pt: { name: 'Português (Brasil)', locale: 'pt-BR', reviewed: false },
  ru: { name: 'Русский', locale: 'ru-RU', reviewed: true },
};

export const LANGS = Object.keys(LANG_INFO);

/**
 * Язык интерфейса по списку языков браузера (navigator.languages): первый, что есть в LANGS, по основному
 * подтегу (de-AT → de, pt-PT → pt). Ничего не подошло — английский.
 */
export function detectLang(list) {
  const prefs = list || (typeof navigator !== 'undefined' ? navigator.languages?.length ? navigator.languages : [navigator.language] : []);
  for (const tag of prefs) {
    const code = String(tag || '').toLowerCase().split(/[-_]/)[0];
    if (LANGS.includes(code)) return code;
  }
  return 'en';
}
