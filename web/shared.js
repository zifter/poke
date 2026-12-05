import { DEFAULT_SYNC_URL } from './sync-url.js';
import { t, setLang } from './i18n.js';

setLang(navigator.language?.startsWith('ru') ? 'ru' : 'en');
document.documentElement.lang = navigator.language?.startsWith('ru') ? 'ru' : 'en';
const status = document.querySelector('[role=status]');
const collator = new Intl.Collator(document.documentElement.lang, { numeric: true, sensitivity: 'base' });
const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const variantLabel = value => ['normal', 'reverse', 'holo', 'promo'].includes(value) ? t('variant.' + value) : value;

function cardTile(card) {
  const tile = document.createElement('article');
  const img = document.createElement('img');
  img.alt = ''; img.loading = 'lazy';
  if (/^https:\/\/(?:images\.pokemontcg\.io|images\.scrydex\.com|assets\.tcgdex\.net|tcgplayer-cdn\.tcgplayer\.com)\//i.test(card.image)) {
    img.src = card.image; tile.append(img);
  }
  const name = document.createElement('h2'), detail = document.createElement('small');
  name.textContent = card.name;
  detail.textContent = [card.set_name, '#' + card.number, variantLabel(card.variant), '×' + card.qty].join(' · ');
  tile.append(name, detail);
  return tile;
}

function showCards(cards) {
  if (!cards.length) { status.textContent = t('share.empty'); return; }
  const form = document.querySelector('#controls'), grid = document.querySelector('main');
  if (!form) {
    grid.replaceChildren(...cards.map(cardTile));
    status.textContent = '';
    return;
  }
  const { query, set, variant, order, copies } = form.elements;
  const entries = cards.map(card => ({
    card, tile: cardTile(card),
    search: fold([card.name, card.set_name, '#' + card.number].join(' ')),
  }));
  form.querySelectorAll('[data-key]').forEach(label => { label.textContent = t(label.dataset.key); });
  function addFilter(select, key, label) {
    select.add(new Option(t('filter.all'), '', true, true));
    const values = [...new Set(cards.map(card => card[key]).filter(Boolean))];
    values.sort((a, b) => collator.compare(label(a), label(b)));
    for (const value of values) select.add(new Option(label(value), value));
  }
  addFilter(set, 'set_name', name => name);
  addFilter(variant, 'variant', variantLabel);
  for (const key of ['original','name','number','qty']) {
    order.add(new Option(t('view.' + key), key, key === 'original', key === 'original'));
  }
  const priceModes = ['expensive', 'cheap'];
  if (cards.some(card => card.card_id)) {
    for (const mode of priceModes) order.add(new Option(t('view.' + mode), mode));
  }
  let ranksReady = false, loading;
  async function loadRanks() {
    const response = await fetch('./api/price-ranks', { credentials: 'omit', signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error();
    const { ranks } = await response.json();
    const byId = new Map(ranks.map(([id, regular, reverse]) => [id, [regular, reverse]]));
    for (const entry of entries) entry.rank = byId.get(entry.card.card_id)?.[entry.card.variant === 'reverse' ? 1 : 0] || 0;
    ranksReady = true;
  }
  const bySet = (a,b) => collator.compare(a.card.set_name, b.card.set_name) || collator.compare(a.card.number, b.card.number);
  const sorts = {
    name: (a,b) => collator.compare(a.card.name, b.card.name) || bySet(a,b),
    number: bySet,
    qty: (a,b) => b.card.qty - a.card.qty || bySet(a,b),
  };
  function render() {
    const terms = fold(query.value).trim().split(/\s+/).filter(Boolean);
    const shown = entries.filter(({card, search}) => (!set.value || set.value === card.set_name) &&
      (!variant.value || variant.value === card.variant) && (!copies.checked || card.qty > 1) &&
      terms.every(term => search.includes(term)));
    const byPrice = priceModes.includes(order.value);
    if (byPrice && ranksReady) {
      const direction = order.value === 'cheap' ? 1 : -1;
      shown.sort((a,b) => (Number(!a.rank) - Number(!b.rank)) || direction * (a.rank - b.rank) || bySet(a,b));
    }
    if (sorts[order.value]) shown.sort(sorts[order.value]);
    grid.replaceChildren(...shown.map(entry => entry.tile));
    status.textContent = shown.length ? t('view.count', { shown: shown.length, total: cards.length,
      qty: shown.reduce((sum, entry) => sum + Number(entry.card.qty), 0) }) : t('view.none');
  }
  form.oninput = async () => {
    render();
    if (!priceModes.includes(order.value) || ranksReady) return;
    status.textContent = t('view.loadingRanks');
    if (loading) return;
    try {
      loading = loadRanks();
      await loading;
      render();
    } catch {
      if (priceModes.includes(order.value)) {
        order.value = 'original';
        render();
        status.textContent = t('view.ranksUnavailable');
      }
    } finally { loading = null; }
  };
  form.onreset = () => queueMicrotask(render);
  form.onsubmit = event => event.preventDefault();
  form.hidden = false;
  render();
}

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
    showCards(data.cards);
  } catch { status.textContent = t(navigator.onLine ? 'share.unavailable' : 'net.offline'); }
}
window.addEventListener('hashchange', () => location.reload());
readCollection();
