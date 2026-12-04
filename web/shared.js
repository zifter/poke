import { t, setLang } from './i18n.js';

setLang(navigator.language?.startsWith('ru') ? 'ru' : 'en');
document.documentElement.lang = navigator.language?.startsWith('ru') ? 'ru' : 'en';
const status = document.querySelector('[role=status]');
async function readCollection() {
  const hash = location.hash.slice(1);
  const match = /^([ds])\/([\w-]{1,200})\/([a-f0-9-]{36})$/.exec(hash);
  if (!match) { status.textContent = t('share.missing'); return; }
  const [, type, source, id] = match;
  const options = { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(45000) };
  status.textContent = t('common.loadingShort');
  try {
    const response = type === 'd'
      ? await fetch('./api/shared/' + source + '/' + id, options)
      : await fetch('https://script.google.com/macros/s/' + source + '/exec', {
        ...options, method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ action: 'readShare', id }),
      });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      status.textContent = t(response.status === 404 || (response.ok && !data.error) ? 'share.missing' : 'share.unavailable');
      return;
    }
    document.title = document.querySelector('h1').textContent = data.name;
    const container = document.querySelector('main');
    for (const card of data.cards) {
      const tile = document.createElement('article');
      const img = document.createElement('img');
      img.alt = ''; img.loading = 'lazy';
      if (/^https:\/\/(?:images\.pokemontcg\.io|images\.scrydex\.com|assets\.tcgdex\.net|tcgplayer-cdn\.tcgplayer\.com)\//i.test(card.image)) {
        img.src = card.image; tile.append(img);
      }
      const name = document.createElement('h2'), detail = document.createElement('small');
      name.textContent = card.name;
      detail.textContent = [card.set_name, '#' + card.number, card.variant, '×' + card.qty].join(' · ');
      tile.append(name, detail); container.append(tile);
    }
    status.textContent = data.cards.length ? '' : t('share.empty');
  } catch { status.textContent = t(navigator.onLine ? 'share.unavailable' : 'net.offline'); }
}
window.addEventListener('hashchange', () => location.reload());
readCollection();
