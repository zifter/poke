// The /<code>/ landing page (built by tools/build_landing.py): the text is already in HTML, this is only behavior.
// No manifest, so that this page itself does not get onto the Home Screen: on a phone the main button leads
// into the app with ?install=1, where there is an install button (beforeinstallprompt) or an iPhone hint.
// In in-app browsers (Telegram, etc.) — "open in browser". The chosen language is remembered for /about.
const $ = s => document.querySelector(s);
const code = document.documentElement.lang;

const ua = navigator.userAgent;
const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const android = /Android/.test(ua);
const inApp = /Telegram|Instagram|FBAN|FBAV|Line\/|VKClient|MicroMessenger|; wv\)/.test(ua);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const offerInstall = (ios || android) && !standalone && !inApp;

// Campaign tags (?ref=…) go into the app together with the language.
const ref = new URLSearchParams(location.search).get('ref');
const open = $('#openBtn');
open.href = '../?' + (offerInstall ? 'install=1&' : '') + 'lang=' + code + (ref ? '&ref=' + encodeURIComponent(ref) : '');
if (offerInstall) open.textContent = open.dataset.installText;

// The language a person opened is the choice for /about (the redirect) in this browser.
const remember = lang => { try { localStorage.setItem('lang', lang); } catch { /* private mode */ } };
for (const a of document.querySelectorAll('a[data-lang]')) a.addEventListener('click', () => remember(a.dataset.lang));
if (new URLSearchParams(location.search).has('lang') || document.referrer.startsWith(location.origin)) remember(code);

// The relevant instructions come first and expanded.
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
