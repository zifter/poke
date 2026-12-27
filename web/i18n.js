// Interface language: t(key, params) with {name} substitutions and plurals, formatting money,
// numbers and dates per language (Intl). Dictionaries — one file per language in web/i18n/<code>.js (export const I18N_<CODE>).
// ru and en are always loaded: en is the fallback for missing keys, ru is the sync log language
// (an error reason is written in Russian via tIn('ru', …) and translated for display by tFromRu). Other languages
// load on selection (loadLang / useLang); the service worker keeps all files in the shell for offline use.
// A new language: a web/i18n/<code>.js file with the same keys as en.js, and a line in LANG_INFO (web/langs.js).
// The language choice is stored in IndexedDB, the meta store, key LANG_KEY (no new database version).
// A module without the DOM: tests in Node import it too.
import { I18N_RU } from './i18n/ru.js';
import { I18N_EN } from './i18n/en.js';
import { LANG_INFO, LANGS, detectLang } from './langs.js';

/*
 * A value is a string or, for numbers, an object of forms per the language locale's Intl.PluralRules: ru and pl — one/few/many/other,
 * en, de, el — one/other, fr, it, es, pt — one/many/other (many — only for millions, optional).
 * The number that selects the form is params.n. The language list is web/langs.js.
 */
const I18N_DICTS = { ru: I18N_RU, en: I18N_EN };

export { LANGS, detectLang };
/** The language's name in itself — the switch label. */
export const LANG_NAMES = Object.fromEntries(LANGS.map(code => [code, LANG_INFO[code].name]));
/** The Intl locale of each language. */
export const LANG_LOCALES = Object.fromEntries(LANGS.map(code => [code, LANG_INFO[code].locale]));
/** The key in the IndexedDB meta store. */
export const LANG_KEY = 'lang';
/** Loaded dictionaries (ru and en — always). */
export const DICTS = I18N_DICTS;

let i18nCurrent = 'ru';
const i18nCache = new Map();

export const lang = () => i18nCurrent;
export const locale = () => LANG_LOCALES[i18nCurrent] || 'en-GB';
/** Whether the current (or given) language's translation has been reviewed by a native speaker. */
export const langReviewed = (code = i18nCurrent) => LANG_INFO[code]?.reviewed !== false;

/** A synchronous language change; the dictionary must already be loaded (ru and en — always), otherwise English. */
export function setLang(next) {
  i18nCurrent = LANGS.includes(next) && I18N_DICTS[next] ? next : LANGS.includes(next) ? 'en' : 'ru';
  return i18nCurrent;
}

/** Load a language dictionary (a dynamic import from web/i18n/). An unknown code or a failure — false. */
export async function loadLang(code) {
  if (!LANGS.includes(code)) return false;
  if (I18N_DICTS[code]) return true;
  try {
    const mod = await import(`./i18n/${code}.js`);
    I18N_DICTS[code] = mod['I18N_' + code.toUpperCase()];
    return Boolean(I18N_DICTS[code]);
  } catch { return false; }
}

/** Load the dictionary and switch to the language. Returns the active code (without a dictionary — English). */
export async function useLang(code) {
  await loadLang(code);
  return setLang(code);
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

/** An interface string in the current language; {name} is replaced from params, params.n selects the plural form. */
export const t = (key, params) => i18nFormat(i18nCurrent, key, params);
/** The same in a given language (for example, ru for writing to the spreadsheet log). */
export const tIn = (code, key, params) => i18nFormat(code, key, params);

/** Text written in Russian (for example, an error reason in the log) in the current language; unknown text as is. */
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
// Display currency: amounts in euros are converted at the rate from the catalog snapshot (ECB).
// Amounts in other currencies (TCGplayer in dollars) are shown as is.
let displayCurrency = { code: 'EUR', rate: 1 };
export function setDisplayCurrency(code, rate) {
  displayCurrency = code && code !== 'EUR' && Number(rate) > 0 ? { code, rate: Number(rate) } : { code: 'EUR', rate: 1 };
}
export const displayCurrencyCode = () => displayCurrency.code;
export const displayCurrencyRate = () => displayCurrency.rate;
/** An amount in the original currency without conversion: marketplace values in the card dialog. */
export const fmtSourceMoney = (value, currency = 'EUR') => i18nNumberFormat({ style: 'currency', currency }).format(Number(value) || 0);
/** An amount per language: "12,50 €" / "€12.50"; euros — in the display currency. */
export const fmtMoney = (value, currency = 'EUR') => currency === 'EUR' && displayCurrency.code !== 'EUR'
  ? fmtSourceMoney((Number(value) || 0) * displayCurrency.rate, displayCurrency.code) : fmtSourceMoney(value, currency);
export const fmtNum = (value, options = {}) => i18nNumberFormat(options).format(Number(value) || 0);
export const fmtPercent = (value, digits = 1) => i18nNumberFormat({ style: 'percent', maximumFractionDigits: digits }).format(Number(value) || 0);
/** Date and time per language; without options — like toLocaleString. */
export const fmtDate = (value, options) => new Date(value).toLocaleString(locale(), options);
