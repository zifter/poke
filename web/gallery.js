import { t } from './i18n.js';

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

export function showCards(root, cards, { price, state = {} } = {}) {
  root.classList.add('card-gallery');
  if (!cards.length) { root.textContent = t('share.empty'); return; }
  const collator = new Intl.Collator(document.documentElement.lang, { numeric: true, sensitivity: 'base' });
  const field = (key, control) => `<label><span>${t('view.' + key)}</span>${control}</label>`;
  root.innerHTML = `<form id="controls" class="gallery-layout">
    <aside class="gallery-rail">
      <div class="gallery-head"><strong>${t('view.filters')}</strong>
        <button type="button" class="gallery-toggle" aria-controls="gallery-fields">${t('view.filters')}</button>
        <button type="reset">${t('view.reset')}</button></div>
      <div class="gallery-fields" id="gallery-fields">
        ${field('search', '<input type="search" name="query">')}
        ${field('set', '<select name="set"></select>')}
        ${field('variant', '<select name="variant"></select>')}
        ${field('sort', '<select name="order"></select>')}
      </div>
    </aside>
    <div class="gallery-results"><p role="status"></p><div class="gallery-grid"></div></div></form>`;
  const form = root.querySelector('form'), grid = root.querySelector('.gallery-grid');
  const status = root.querySelector('[role=status]'), toggle = root.querySelector('.gallery-toggle');
  function expand(open) {
    state.expanded = open;
    toggle.setAttribute('aria-expanded', String(open));
    form.classList.toggle('expanded', open);
  }
  expand(!!state.expanded);
  toggle.onclick = () => expand(!state.expanded);
  const { query, set, variant, order } = form.elements;
  const entries = cards.map(card => ({
    card, tile: cardTile(card), rank: price?.(card) || 0,
    search: fold([card.name, card.set_name, '#' + card.number].join(' ')),
  }));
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
  let ranksReady = !!price, loading;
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
  for (const control of [query, set, variant, order]) {
    if (state[control.name]) control.value = state[control.name];
  }
  if (!order.value) order.value = 'original';
  function render() {
    for (const control of [query, set, variant, order]) state[control.name] = control.value;
    const terms = fold(query.value).trim().split(/\s+/).filter(Boolean);
    const shown = entries.filter(({card, search}) => (!set.value || set.value === card.set_name) &&
      (!variant.value || variant.value === card.variant) &&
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
  render();
}
