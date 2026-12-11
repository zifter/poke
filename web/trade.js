// A trade wishlist on someone else's collection page (shared.html): the link recipient marks cards,
// reviews the list, writes a name/contact/comment and sends it to the owner. Without sign-in or registration.
// The draft (selection, name, contact) is only in the recipient's browser, localStorage; everything works without it.
import { showCards } from './gallery.js';
import { t } from './i18n.js';
import { track } from './telemetry.js';
import { finishLabel } from './finishes.js';

const tradeKey = c => c.card_id ? c.card_id + '|' + c.variant : [c.name, c.set_name, c.number, c.variant].join('|');
// Variant labels, including special finishes (reverse.pokeball → "Reverse · Poké Ball").
const variantLabel = value => finishLabel(value);
const IMAGE = /^https:\/\/(?:images\.pokemontcg\.io|images\.scrydex\.com|assets\.tcgdex\.net|tcgplayer-cdn\.tcgplayer\.com)\//i;
const load = key => { try { return JSON.parse(localStorage.getItem(key)) || null; } catch { return null; } };
const save = (key, value) => { try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window */ } };

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(child => child != null));
  return node;
}

export function startTrade(root, sourceCards, { submit, draftKey, owner, captcha, prices = true }) {
  const cards = sourceCards.map((card, i) => ({ ...card, uid: 'c' + i }));
  const byUid = new Map(cards.map(card => [card.uid, card]));
  const selected = new Set(), qty = new Map(), state = {};
  let picking = false;

  // The draft keeps the card key (card_id|variant), not the index: the selection contents may have changed.
  const draft = load(draftKey);
  for (const [key, n] of Object.entries(draft?.items || {})) {
    const card = cards.find(c => tradeKey(c) === key && !selected.has(c.uid));
    if (!card) continue;
    selected.add(card.uid);
    qty.set(card.uid, Math.max(1, Math.min(Number(n) || 1, Number(card.qty) || 1)));
  }
  const keep = () => save(draftKey, selected.size ? { items: Object.fromEntries([...selected].map(uid => [tradeKey(byUid.get(uid)), qty.get(uid) || 1])) } : null);

  const bar = el('div', { className: 'trade-bar' });
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', t('trade.title'));
  const dialog = el('dialog', { className: 'trade-dialog' });
  document.body.append(bar, dialog);
  if (!cards.length) { showCards(root, cards); bar.hidden = true; return; }

  function render() {
    for (const uid of selected) if (!qty.has(uid)) qty.set(uid, 1);
    for (const uid of qty.keys()) if (!selected.has(uid)) qty.delete(uid);
    keep();
    showCards(root, cards, picking ? { state, selected, onPick: renderBar, prices } : { state, prices });
    root.classList.toggle('trade-picking', picking);
    renderBar();
  }

  function renderBar() {
    for (const uid of selected) if (!qty.has(uid)) qty.set(uid, 1);
    for (const uid of [...qty.keys()]) if (!selected.has(uid)) qty.delete(uid);
    keep();
    bar.replaceChildren();
    if (!picking) {
      const start = el('button', { type: 'button', className: 'btn primary', textContent: selected.size ? t('trade.continue', { n: selected.size }) : t('trade.start') });
      start.onclick = () => { picking = true; render(); root.querySelector('.tile-action')?.focus(); };
      bar.append(el('p', { textContent: t('trade.invite') }), start);
      return;
    }
    const count = el('p', { textContent: selected.size ? t('trade.chosen', { n: selected.size }) : t('trade.hint') });
    count.setAttribute('aria-live', 'polite');
    const cancel = el('button', { type: 'button', className: 'btn', textContent: t('trade.done') });
    cancel.onclick = () => { picking = false; render(); };
    const next = el('button', { type: 'button', className: 'btn primary', textContent: t('trade.review'), disabled: !selected.size });
    next.onclick = review;
    bar.append(count, el('div', { className: 'trade-actions' }, cancel, next));
  }

  function review() {
    const me = load('trade:me') || {};
    let changed = false;
    const form = el('form', { method: 'dialog' });
    const list = el('ul', { className: 'trade-items' });
    const total = el('p', { className: 'trade-total' });
    function fill() {
      list.replaceChildren(...[...selected].map(uid => {
        const card = byUid.get(uid);
        const img = IMAGE.test(card.image) ? el('img', { src: card.image, alt: '', loading: 'lazy' }) : el('span', { className: 'trade-noimg' });
        const detail = [card.set_name, '#' + card.number, variantLabel(card.variant)].filter(Boolean).join(' · ');
        let amount = null;
        if (Number(card.qty) > 1) {
          amount = el('select', { ariaLabel: t('trade.qty', { name: card.name }) });
          for (let n = 1; n <= Math.min(Number(card.qty), 99); n++) amount.add(new Option('×' + n, n, false, qty.get(uid) === n));
          amount.onchange = () => { qty.set(uid, Number(amount.value)); keep(); sum(); };
        }
        const remove = el('button', { type: 'button', className: 'btn trade-remove', textContent: t('trade.remove'), ariaLabel: t('trade.removeCard', { name: card.name }) });
        remove.onclick = () => {
          selected.delete(uid); qty.delete(uid); keep(); changed = true;
          if (!selected.size) { dialog.close(); return; }
          fill();
          list.querySelector('.trade-remove')?.focus();
        };
        return el('li', {}, img, el('div', {}, el('b', { textContent: card.name }), el('small', { textContent: detail })), amount, remove);
      }));
      sum();
    }
    const sum = () => { total.textContent = t('trade.total', { n: [...selected].reduce((s, uid) => s + (qty.get(uid) || 1), 0) }); };
    const field = (label, control) => el('label', {}, el('span', { textContent: label }), control);
    const name = el('input', { name: 'from_name', required: true, maxLength: 80, autocomplete: 'name', value: me.from_name || '' });
    const contact = el('input', { name: 'contact', maxLength: 200, value: me.contact || '', placeholder: t('trade.contactHint') });
    const comment = el('textarea', { name: 'comment', maxLength: 1000, rows: 3, placeholder: t('trade.commentHint') });
    const human = el('div', { className: 'trade-captcha' });
    const widget = captcha ? captcha(human).catch(() => 'broken') : Promise.resolve(null);
    const status = el('p', { className: 'trade-status' });
    status.setAttribute('role', 'status');
    const back = el('button', { type: 'button', className: 'btn', textContent: t('trade.back') });
    back.onclick = () => dialog.close();
    const send = el('button', { type: 'submit', className: 'btn primary', textContent: t('trade.send') });
    form.append(
      el('div', { className: 'trade-head' }, el('h2', { textContent: t('trade.title') }),
        el('button', { type: 'button', className: 'trade-x', textContent: '×', ariaLabel: t('common.close'), onclick: () => dialog.close() })),
      el('p', { className: 'trade-lead', textContent: t('trade.lead', { owner }) }),
      list, total,
      field(t('trade.name'), name), field(t('trade.contact'), contact), field(t('trade.comment'), comment),
      human, status, el('div', { className: 'trade-actions' }, back, send));
    form.onsubmit = async event => {
      event.preventDefault();
      if (!name.value.trim()) { name.focus(); return; }
      save('trade:me', { from_name: name.value.trim(), contact: contact.value.trim() });
      const items = [...selected].map(uid => {
        const { card_id, name: cardName, set_name, number, variant } = byUid.get(uid);
        return { card_id, name: cardName, set_name, number, variant, qty: qty.get(uid) || 1 };
      });
      const check = await widget;
      const token = check && check !== 'broken' ? check.token() : '';
      if (check && !token) { status.textContent = t('trade.error.captcha'); return; }
      send.disabled = true;
      status.textContent = t('trade.sending');
      let error = 'failed';
      try {
        const response = await submit({ from_name: name.value.trim(), contact: contact.value.trim(), comment: comment.value.trim(), items }, token);
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.ok) error = null;
        else if (['changed', 'rate', 'missing', 'captcha'].includes(data.error)) error = data.error;
      } catch { error = navigator.onLine ? 'failed' : 'offline'; }
      send.disabled = false;
      if (error) { if (check && check !== 'broken') check.reset(); status.textContent = t('trade.error.' + error); return; }
      const sent = items.reduce((s, item) => s + item.qty, 0);
      track('trade_sent', { cards: sent });
      selected.clear(); qty.clear(); picking = false; save(draftKey, null);
      render();
      const ok = el('button', { type: 'button', className: 'btn primary', textContent: t('trade.ok'), onclick: () => dialog.close() });
      dialog.replaceChildren(el('div', { className: 'trade-sent' },
        el('h2', { textContent: t('trade.sentTitle') }), el('p', { textContent: t('trade.sentText', { owner, n: sent }) }), ok));
      ok.focus();
    };
    fill();
    dialog.replaceChildren(form);
    dialog.onclose = () => { if (picking && changed) render(); };
    dialog.showModal();
    (name.value ? send : name).focus();
  }

  if (selected.size) picking = true;
  render();
}
