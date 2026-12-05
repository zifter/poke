import { showCards } from './gallery.js';
import { DEFAULT_SYNC_URL } from './sync-url.js';
import { t, setLang } from './i18n.js';

setLang(navigator.language?.startsWith('ru') ? 'ru' : 'en');
document.documentElement.lang = navigator.language?.startsWith('ru') ? 'ru' : 'en';
const status = document.querySelector('[role=status]');
async function readCollection() {
  const hash = location.hash.slice(1);
  const match = /^([ds])\/([\w-]{1,200})\/([a-f0-9-]{36})$/.exec(hash);
  const driveCode = /^[\w-]{22}$/.test(hash);
  const legacyCode = /^s\.([\w-]{22})$/.exec(hash);
  if (!match && !driveCode && !legacyCode) { status.textContent = t('share.missing'); return; }
  const options = { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(45000) };
  status.textContent = t('common.loadingShort');
  try {
    let response;
    if (driveCode) {
      response = await fetch('./api/shared/resolve', { ...options, method: 'POST', headers: { 'x-share-code': hash } });
    } else if (match?.[1] === 'd') {
      response = await fetch('./api/shared/' + match[2] + '/' + match[3], options);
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
      response = await fetch(endpoint, { ...options, method: 'POST', headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ action: 'readShare', id }) });
    }
    const data = await response.json();
    if (!response.ok || !data.ok) {
      status.textContent = t(response.status === 404 || (response.ok && !data.error) ? 'share.missing' : 'share.unavailable');
      return;
    }
    document.title = document.querySelector('h1').textContent = data.name;
    document.querySelector('#controls')?.remove();
    status.remove();
    showCards(document.querySelector('main'), data.cards);
  } catch { status.textContent = t(navigator.onLine ? 'share.unavailable' : 'net.offline'); }
}
window.addEventListener('hashchange', () => location.reload());
readCollection();
