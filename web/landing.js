// Лендинг /<код>/ (собран tools/build_landing.py): текст уже в HTML, здесь — только поведение.
// Manifest не подключён, чтобы на «Домой» не попала сама эта страница: на телефоне главная кнопка ведёт
// в приложение с ?install=1, там — кнопка установки (beforeinstallprompt) или подсказка для iPhone.
// Во встроенных браузерах (Telegram и т. п.) — «открой в браузере». Выбранный язык запоминается для /about.
const $ = s => document.querySelector(s);
const code = document.documentElement.lang;

const ua = navigator.userAgent;
const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const android = /Android/.test(ua);
const inApp = /Telegram|Instagram|FBAN|FBAV|Line\/|VKClient|MicroMessenger|; wv\)/.test(ua);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const offerInstall = (ios || android) && !standalone && !inApp;

// Метки кампаний (?ref=…) переходят в приложение вместе с языком.
const ref = new URLSearchParams(location.search).get('ref');
const open = $('#openBtn');
open.href = '../?' + (offerInstall ? 'install=1&' : '') + 'lang=' + code + (ref ? '&ref=' + encodeURIComponent(ref) : '');
if (offerInstall) open.textContent = open.dataset.installText;

// Язык, открытый человеком, — выбор для /about (перенаправление) в этом браузере.
const remember = lang => { try { localStorage.setItem('lang', lang); } catch { /* приватный режим */ } };
for (const a of document.querySelectorAll('a[data-lang]')) a.addEventListener('click', () => remember(a.dataset.lang));
if (new URLSearchParams(location.search).has('lang') || document.referrer.startsWith(location.origin)) remember(code);

// Нужная инструкция — первой и раскрытой.
const steps = $(ios ? '#stepsIos' : android ? '#stepsAndroid' : '#stepsDesktop');
steps.open = true;
steps.parentElement.prepend(steps);

if (standalone) { $('#installLink').hidden = true; $('#installedNote').hidden = false; }
if (inApp) {
  $('#inApp').hidden = false;
  $('#copyLink').onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); $('#copyLink').textContent = $('#copyLink').dataset.copied; }
    catch { $('#copyLink').replaceWith(Object.assign(document.createElement('code'), { textContent: location.href })); }
  };
}
