import { DEFAULT_SYNC_URL } from './sync-url.js';
import { t, useLang, detectLang } from './i18n.js';
import { startTrade } from './trade.js';
import { turnstileWidget } from './turnstile.js';
import { initTelemetry, track } from './telemetry.js';
initTelemetry('shared');

document.documentElement.lang = await useLang(detectLang());
const status = document.querySelector('[role=status]');

// The invitation to start your own collection is a compact banner above the cards (owner's decision 2026-12-07). It leads to /about, which explains
// how to install (no manifest here, so that someone else's collection does not get onto the Home Screen).
const esc = text => text.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
function showPromo(missing = false) {
  const box = document.querySelector('.promo');
  box.innerHTML = (missing ? `<h2 id="promoTitle">${esc(t('promo.missingTitle'))}</h2><p>${esc(t('promo.missingText'))}</p>`
    : `<p id="promoTitle">${esc(t('promo.line'))}</p>`)
    + `<div class="row"><a class="btn${missing ? ' primary' : ''}" href="./about">${esc(t('promo.start'))}</a>
    <small>${esc(t('promo.note'))}</small></div>`;
  box.hidden = false;
}
// The viewer's own "No prices": if it is on in the app on this device, there is no price sorting.
// Read only: no database — we do not create it (otherwise the first app install would start with an empty version 1).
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

// The short code of a Drive link: the first 128 bits of SHA-256('<account>/<id>') in base64url (worker/google-collection.js, shareCode).
export async function shortCode(account, id) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(account + '/' + id)));
  return btoa(String.fromCharCode(...digest.slice(0, 16))).replaceAll('+', '-').replaceAll('/', '_').slice(0, 22);
}
// replaceState fires no hashchange (no reload). A saved trade draft moves to the new address.
async function toShortCode(hash, account, id) {
  let code;
  try { code = await shortCode(account, id); } catch { return; }
  try {
    const draft = localStorage.getItem('trade:' + hash);
    if (draft !== null && localStorage.getItem('trade:' + code) === null) localStorage.setItem('trade:' + code, draft);
    if (draft !== null) localStorage.removeItem('trade:' + hash);
  } catch { /* private window: the draft stays under the old key */ }
  try { history.replaceState(null, '', '#' + code); } catch { /* keep the old address */ }
}

async function readCollection() {
  const hash = location.hash.slice(1);
  const match = /^([ds])\/([\w-]{1,200})\/([a-f0-9-]{36})$/.exec(hash);
  const driveCode = /^[\w-]{22}$/.test(hash);
  const legacyCode = /^s\.([\w-]{22})$/.exec(hash);
  // Apps Script links — only to our backend: otherwise any foreign script would show its own data
  // and accept trade requests on behalf of this site.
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
      // An old direct link: the account and link id go in a header, never in a URL path (paths reach logs).
      const link = { 'x-share-link': match[2] + '/' + match[3] };
      response = await fetch('./api/shared/resolve', { ...post, headers: link });
      submit = (trade, token) => fetch('./api/shared/resolve/trade', { ...post, headers: { ...link, 'content-type': 'text/plain', ...human(token) }, body: JSON.stringify(trade) });
      captcha = turnstileWidget;
      // After it opens, the address becomes the short code (the server has made its route): the account id leaves the address bar.
      if (response.ok) await toShortCode(hash, match[2], match[3]);
    } else {
      // Old links to the owner's sheet go through the Worker (limit, cache, Turnstile), not straight to Apps Script.
      let id;
      if (legacyCode) {
        const raw = atob(legacyCode[1].replaceAll('-', '+').replaceAll('_', '/'));
        const hex = [...raw].map(char => char.charCodeAt(0).toString(16).padStart(2,'0')).join('');
        id = [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
      } else {
        id = match[3];
      }
      response = await fetch('./api/shared/legacy/' + id, options);
      submit = (trade, token) => fetch('./api/shared/legacy/' + id + '/trade', { ...post, headers: { 'content-type': 'text/plain', ...human(token) }, body: JSON.stringify(trade) });
      captcha = turnstileWidget;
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
    startTrade(document.querySelector('main'), data.cards, { submit, draftKey: 'trade:' + location.hash.slice(1), owner: data.name, captcha,
      prices: !await viewerHidesPrices() });
    showPromo();
  } catch { status.textContent = t(navigator.onLine ? 'share.unavailable' : 'net.offline'); showPromo(); }
}
window.addEventListener('hashchange', () => location.reload());
readCollection();
