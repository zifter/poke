// Список языков интерфейса и выбор языка по языкам браузера — без словарей, чтобы лёгкие страницы
// (перенаправление /about, лендинги) не грузили тексты приложения. Словари — web/i18n/<код>.js, t() — web/i18n.js.
// Новый язык: строка здесь и файл словаря; лендинг и sitemap — tools/build_landing.py.

/*
 * name — название на самом языке (подпись переключателя), locale — локаль Intl (деньги, даты, формы числа),
 * reviewed: false — перевод автоматический, носитель его ещё не проверил (настройки показывают «перевод в бета-версии»).
 */
export const LANG_INFO = {
  en: { name: 'English', locale: 'en-GB', reviewed: true },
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
