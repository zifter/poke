// Публичная страница «О приложении»: что умеет Cards и как установить на телефон.
// Язык — ?lang=, иначе язык браузера. Manifest здесь не подключён, чтобы на «Домой» не попала сама эта
// страница: на телефоне главная кнопка ведёт в приложение с ?install=1, там — кнопка установки
// (beforeinstallprompt) или подсказка для iPhone. Во встроенных браузерах (Telegram и т. п.) — «открой в браузере».
import { t, useLang, detectLang, LANGS } from './i18n.js';

const $ = s => document.querySelector(s);
const pick = new URLSearchParams(location.search).get('lang');
let current = LANGS.includes(pick) ? pick : detectLang();

const ua = navigator.userAgent;
const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const android = /Android/.test(ua);
const inApp = /Telegram|Instagram|FBAN|FBAV|Line\/|VKClient|MicroMessenger|; wv\)/.test(ua);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const offerInstall = (ios || android) && !standalone && !inApp;

async function render(code) {
  current = code = await useLang(code);
  document.documentElement.lang = code;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  if (offerInstall) $('#openBtn').textContent = t('about.openInstall');
  // Язык переходит в приложение (там он применяется, только если ещё не выбран).
  $('#openBtn').href = './?' + (offerInstall ? 'install=1&' : '') + 'lang=' + code;
  $('.brand').href = './?lang=' + code;
  document.title = t('about.title');
  document.querySelector('meta[name=description]').content = t('about.desc');
  for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === code));
}

for (const b of document.querySelectorAll('[data-lang]')) b.onclick = async () => {
  await render(b.dataset.lang);
  const url = new URL(location.href);
  url.searchParams.set('lang', b.dataset.lang);
  history.replaceState(null, '', url);
};
await render(current);

// Нужная инструкция — первой и раскрытой.
const steps = $(ios ? '#stepsIos' : android ? '#stepsAndroid' : '#stepsDesktop');
steps.open = true;
steps.parentElement.prepend(steps);

if (standalone) { $('#installLink').hidden = true; $('#installedNote').hidden = false; }
if (inApp) {
  $('#inApp').hidden = false;
  $('#copyLink').onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); $('#copyLink').textContent = t('about.copied'); }
    catch { $('#copyLink').replaceWith(Object.assign(document.createElement('code'), { textContent: location.href })); }
  };
}
