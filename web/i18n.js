// Язык интерфейса: t(key, params) с подстановками {name} и множественным числом, форматирование денег,
// чисел и дат по языку (Intl). Словари — по файлу на язык в web/i18n/<код>.js (export const I18N_<КОД>).
// ru и en подключены всегда: en — запасной для недостающих ключей, ru — язык журнала синхронизации
// (причина ошибки пишется по-русски через tIn('ru', …) и переводится при показе tFromRu). Остальные языки
// грузятся по выбору (loadLang / useLang); service worker держит все файлы в оболочке для офлайна.
// Новый язык: файл web/i18n/<код>.js с теми же ключами, что en.js, и строка в LANG_INFO.
// Выбор языка хранится в IndexedDB, хранилище meta, ключ LANG_KEY (без новой версии базы).
// Модуль без DOM: его подключают и тесты в Node.
import { I18N_RU } from './i18n/ru.js';
import { I18N_EN } from './i18n/en.js';

/*
 * Значение — строка или, для чисел, объект форм по Intl.PluralRules локали языка: ru и pl — one/few/many/other,
 * en, de, el — one/other, fr, it, es, pt — one/many/other (many — только для миллионов, необязательна).
 * Число для выбора формы — params.n.
 *
 * reviewed: false — перевод автоматический, носитель его ещё не проверил; настройки показывают «перевод в бета-версии».
 */
const LANG_INFO = {
  en: { name: 'English', locale: 'en-GB', reviewed: true },
  ru: { name: 'Русский', locale: 'ru-RU', reviewed: true },
};

const I18N_DICTS = { ru: I18N_RU, en: I18N_EN };

export const LANGS = Object.keys(LANG_INFO);
/** Название языка на нём самом — подпись переключателя. */
export const LANG_NAMES = Object.fromEntries(LANGS.map(code => [code, LANG_INFO[code].name]));
/** Локаль Intl каждого языка. */
export const LANG_LOCALES = Object.fromEntries(LANGS.map(code => [code, LANG_INFO[code].locale]));
/** Ключ в хранилище meta IndexedDB. */
export const LANG_KEY = 'lang';
/** Загруженные словари (ru и en — всегда). */
export const DICTS = I18N_DICTS;

let i18nCurrent = 'ru';
const i18nCache = new Map();

export const lang = () => i18nCurrent;
export const locale = () => LANG_LOCALES[i18nCurrent] || 'en-GB';
/** Проверен ли перевод текущего (или заданного) языка носителем. */
export const langReviewed = (code = i18nCurrent) => LANG_INFO[code]?.reviewed !== false;

/** Синхронная смена языка; словарь уже должен быть загружен (ru и en — всегда), иначе — английский. */
export function setLang(next) {
  i18nCurrent = LANGS.includes(next) && I18N_DICTS[next] ? next : LANGS.includes(next) ? 'en' : 'ru';
  return i18nCurrent;
}

/** Загрузить словарь языка (динамический import из web/i18n/). Неизвестный код или сбой — false. */
export async function loadLang(code) {
  if (!LANGS.includes(code)) return false;
  if (I18N_DICTS[code]) return true;
  try {
    const mod = await import(`./i18n/${code}.js`);
    I18N_DICTS[code] = mod['I18N_' + code.toUpperCase()];
    return Boolean(I18N_DICTS[code]);
  } catch { return false; }
}

/** Загрузить словарь и включить язык. Возвращает включённый код (без словаря — английский). */
export async function useLang(code) {
  await loadLang(code);
  return setLang(code);
}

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

function i18nFormat(code, key, params) {
  const dict = I18N_DICTS[code] || I18N_EN;
  let v = dict[key];
  if (v === undefined) v = I18N_EN[key];
  if (v === undefined) v = I18N_RU[key];
  if (v === undefined) return key;
  if (typeof v === 'object') {
    const n = Number(params && params.n);
    v = v[new Intl.PluralRules(LANG_LOCALES[code] || 'en-GB').select(Number.isFinite(n) ? n : 0)] ?? v.other;
  }
  return !params ? v : v.replace(/\{(\w+)\}/g, (m, name) => (params[name] === undefined || params[name] === null ? m : String(params[name])));
}

/** Строка интерфейса на текущем языке; {name} заменяется из params, params.n выбирает форму числа. */
export const t = (key, params) => i18nFormat(i18nCurrent, key, params);
/** То же на заданном языке (например, ru для записи в журнал таблицы). */
export const tIn = (code, key, params) => i18nFormat(code, key, params);

/** Текст, записанный по-русски (например, причина ошибки в журнале), на текущем языке; незнакомый — как есть. */
export function tFromRu(text) {
  const s = String(text ?? '');
  if (i18nCurrent === 'ru') return s;
  const key = Object.keys(I18N_RU).find(k => typeof I18N_RU[k] === 'string' && I18N_RU[k] === s);
  return key ? t(key) : s;
}

function i18nNumberFormat(options) {
  const id = i18nCurrent + JSON.stringify(options);
  if (!i18nCache.has(id)) i18nCache.set(id, new Intl.NumberFormat(locale(), options));
  return i18nCache.get(id);
}
// Валюта показа: суммы в евро пересчитываются по курсу из снимка каталога (ЕЦБ).
// Суммы в других валютах (TCGplayer в долларах) показываются как есть.
let displayCurrency = { code: 'EUR', rate: 1 };
export function setDisplayCurrency(code, rate) {
  displayCurrency = code && code !== 'EUR' && Number(rate) > 0 ? { code, rate: Number(rate) } : { code: 'EUR', rate: 1 };
}
export const displayCurrencyCode = () => displayCurrency.code;
/** Сумма в исходной валюте без пересчёта: значения площадок в окне карты. */
export const fmtSourceMoney = (value, currency = 'EUR') => i18nNumberFormat({ style: 'currency', currency }).format(Number(value) || 0);
/** Сумма по языку: «12,50 €» / «€12.50»; евро — в валюте показа. */
export const fmtMoney = (value, currency = 'EUR') => currency === 'EUR' && displayCurrency.code !== 'EUR'
  ? fmtSourceMoney((Number(value) || 0) * displayCurrency.rate, displayCurrency.code) : fmtSourceMoney(value, currency);
export const fmtNum = (value, options = {}) => i18nNumberFormat(options).format(Number(value) || 0);
export const fmtPercent = (value, digits = 1) => i18nNumberFormat({ style: 'percent', maximumFractionDigits: digits }).format(Number(value) || 0);
/** Дата и время по языку; без options — как toLocaleString. */
export const fmtDate = (value, options) => new Date(value).toLocaleString(locale(), options);
