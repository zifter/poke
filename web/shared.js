import { DEFAULT_SYNC_URL } from './sync-url.js';
import { t, setLang } from './i18n.js';
import { startTrade } from './trade.js';
import { turnstileWidget } from './turnstile.js';
import { initTelemetry, track } from './telemetry.js';
initTelemetry('shared');

setLang(navigator.language?.startsWith('ru') ? 'ru' : 'en');
document.documentElement.lang = navigator.language?.startsWith('ru') ? 'ru' : 'en';
const status = document.querySelector('[role=status]');

// Приглашение завести свою коллекцию — компактная плашка над картами (решение владельца 2026-12-07). Ведёт на /about, где объяснено,
// как установить (здесь manifest не подключён, чтобы на «Домой» не попала чужая коллекция).
const esc = text => text.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
function showPromo(missing = false) {
  const box = document.querySelector('.promo');
  box.innerHTML = (missing ? `<h2 id="promoTitle">${esc(t('promo.missingTitle'))}</h2><p>${esc(t('promo.missingText'))}</p>`
    : `<p id="promoTitle">${esc(t('promo.line'))}</p>`)
    + `<div class="row"><a class="btn${missing ? ' primary' : ''}" href="./about">${esc(t('promo.start'))}</a>
    <small>${esc(t('promo.note'))}</small></div>`;
  box.hidden = false;
}
// «Без цен» у самого зрителя: если на этом устройстве в приложении включено, сортировки по цене нет.
// Только чтение: нет базы — не создаём её (иначе первая установка приложения начиналась бы с пустой версии 1).
export function viewerHidesPrices(idb = globalThis.indexedDB) {
  return new Promise(resolve => {
    try {
      const req = idb.open('pokedex');
      req.onupgradeneeded = () => req.transaction.abort();
      req.onblocked = () => resolve(false);
      req.onerror = () => resolve(false);
      req.onsuccess = () => {
        const db = req.result;
        const done = value => { db.close(); resolve(value); };
        try {
          if (!db.objectStoreNames.contains('meta')) return done(false);
          const get = db.transaction('meta').objectStore('meta').get('sharedSettings');
          get.onsuccess = () => done(!!get.result?.value?.value?.noPrices); // meta: { key, value: { value, dirty, … } }
          get.onerror = () => done(false);
        } catch { done(false); }
      };
    } catch { resolve(false); }
  });
}

async function readCollection() {
  const hash = location.hash.slice(1);
  const match = /^([ds])\/([\w-]{1,200})\/([a-f0-9-]{36})$/.exec(hash);
  const driveCode = /^[\w-]{22}$/.test(hash);
  const legacyCode = /^s\.([\w-]{22})$/.exec(hash);
  // Ссылки на Apps Script — только на наш бэкенд: иначе любой чужой скрипт показывал бы свои данные
  // и принимал запросы на обмен от имени этого сайта.
  const foreign = match?.[1] === 's' && match[2] !== DEFAULT_SYNC_URL.split('/').at(-2);
  if ((!match && !driveCode && !legacyCode) || foreign) { status.remove(); showPromo(true); return; }
  const options = { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(45000) };
  status.textContent = t('common.loadingShort');
  try {
    let response, submit, captcha = null;
    const post = { ...options, method: 'POST' };
    const human = token => token ? { 'x-turnstile': token } : {};
    if (driveCode) {
      response = await fetch('./api/shared/resolve', { ...post, headers: { 'x-share-code': hash } });
      submit = (trade, token) => fetch('./api/shared/resolve/trade', { ...post, headers: { 'x-share-code': hash, 'content-type': 'text/plain', ...human(token) }, body: JSON.stringify(trade) });
      captcha = turnstileWidget;
    } else if (match?.[1] === 'd') {
      response = await fetch('./api/shared/' + match[2] + '/' + match[3], options);
      submit = (trade, token) => fetch('./api/shared/' + match[2] + '/' + match[3] + '/trade', { ...post, headers: { 'content-type': 'text/plain', ...human(token) }, body: JSON.stringify(trade) });
      captcha = turnstileWidget;
    } else {
      let id, endpoint;
      if (legacyCode) {
        const raw = atob(legacyCode[1].replaceAll('-', '+').replaceAll('_', '/'));
        const hex = [...raw].map(char => char.charCodeAt(0).toString(16).padStart(2,'0')).join('');
        id = [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
        endpoint = DEFAULT_SYNC_URL;
      } else {
        id = match[3];
        endpoint = 'https://script.google.com/macros/s/' + match[2] + '/exec';
      }
      response = await fetch(endpoint, { ...post, headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ action: 'readShare', id }) });
      submit = trade => fetch(endpoint, { ...post, headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ action: 'submitTrade', id, trade }) });
    }
    const data = await response.json();
    if (!response.ok || !data.ok) {
      if (response.status === 404 || (response.ok && !data.error)) { status.remove(); showPromo(true); }
      else { status.textContent = t('share.unavailable'); showPromo(); }
      return;
    }
    document.title = document.querySelector('h1').textContent = data.name;
    document.querySelector('#controls')?.remove();
    status.remove();
    track('share_view', { cards: data.cards.length });
    startTrade(document.querySelector('main'), data.cards, { submit, draftKey: 'trade:' + hash, owner: data.name, captcha,
      prices: !await viewerHidesPrices() });
    showPromo();
  } catch { status.textContent = t(navigator.onLine ? 'share.unavailable' : 'net.offline'); showPromo(); }
}
window.addEventListener('hashchange', () => location.reload());
readCollection();
