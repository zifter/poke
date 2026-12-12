import { showCards } from './gallery.js';
import { esc } from './core.js';
import { t, fmtMoney, fmtDate } from './i18n.js';
import { DEFAULT_SYNC_URL, shareConnection } from './net.js';
import { SITE_URL } from './sync-url.js';
import { track } from './telemetry.js';
import { finishLabel } from './finishes.js';

// ---------- Trade requests from link recipients (a trade wishlist, trade.js on the view page) ----------
const TRADE_TTL = 10 * 60 * 1000;
let tradeCount = null;   // { at, promise } — one spreadsheet call per 10 minutes
// Variant labels, including special finishes (reverse.pokeball → "Reverse · Poké Ball").
const variantLabel = value => finishLabel(value);
// Optional link lifetime in days (the same list as SHARE_EXPIRY_DAYS in the DO and SHARE_EXPIRY_DAYS_ in Apps Script).
export const EXPIRY_DAYS = [7, 30, 90];
const expired = link => Boolean(link.expires) && Date.now() >= link.expires;
const expiryLabel = expires => Date.now() >= expires ? t('share.expired')
  : t('share.expiresOn', { date: fmtDate(expires, { day: 'numeric', month: 'short', year: 'numeric' }) });
const IMAGE = /^https:\/\/(?:images\.pokemontcg\.io|images\.scrydex\.com|assets\.tcgdex\.net|tcgplayer-cdn\.tcgplayer\.com)\//i;

function paintBadge(n) {
  const button = document.querySelector('#homeShare');
  if (!button) return;
  button.querySelector('.trade-badge')?.remove();
  if (!n) return;
  const badge = document.createElement('span');
  badge.className = 'trade-badge';
  badge.textContent = n;
  badge.title = badge.ariaLabel = t('trades.newCount', { n });
  button.append(badge);
}

/** The number of new trade requests next to the "Share" button; offline or without sync — nothing. */
export function tradeBadge() {
  if (!navigator.onLine) return;
  if (!tradeCount || Date.now() - tradeCount.at > TRADE_TTL) {
    const entry = { at: Date.now() };
    entry.promise = (async () => {
      const request = await shareConnection();
      // Sync is not connected yet — do not remember zero, ask on the next render.
      if (!request) { if (tradeCount === entry) tradeCount = null; return 0; }
      const { trades } = await request({ op: 'trades' });
      return (trades || []).filter(trade => trade.status === 'new').length;
    })().catch(() => 0);
    tradeCount = entry;
  }
  tradeCount.promise.then(paintBadge);
}

// The contact is free text; we only link obvious emails and Telegram @handles.
function contactHtml(contact) {
  const value = String(contact || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `<a href="mailto:${esc(value)}">${esc(value)}</a>`;
  if (/^@[A-Za-z0-9_]{4,32}$/.test(value)) return `<a href="https://t.me/${esc(value.slice(1))}" target="_blank" rel="noopener noreferrer">${esc(value)}</a>`;
  return esc(value);
}

function tradeText(trade) {
  const lines = trade.items.map(item => `${item.name} · ${item.set_name} #${item.number} · ${variantLabel(item.variant)}${item.qty > 1 ? ' ×' + item.qty : ''}`);
  return [t('trades.from', { name: trade.from_name }) + (trade.contact ? ' (' + trade.contact + ')' : ''), ...lines,
    trade.comment ? '\n' + trade.comment : ''].filter(Boolean).join('\n');
}

async function showTrades(box, request, copy, price) {
  let trades;
  try { ({ trades } = await request({ op: 'trades' })); }
  catch { box.hidden = true; return; }   // an old backend without trade requests
  trades = trades || [];
  const fresh = trades.filter(trade => trade.status === 'new').length;
  tradeCount = { at: Date.now(), promise: Promise.resolve(fresh) };
  paintBadge(fresh);
  box.hidden = false;
  box.innerHTML = `<h3>${t('trades.title')}${fresh ? ` <span class="trade-badge">${fresh}</span>` : ''}</h3>` + (trades.map((trade, index) => {
    const value = trade.items.reduce((sum, item) => sum + (price?.(item) || 0) * item.qty, 0);
    const items = trade.items.map(item => `<li>${IMAGE.test(item.image) ? `<img src="${esc(item.image)}" alt="" loading="lazy">` : '<span></span>'}
      <div><b>${esc(item.name)}</b><small>${esc([item.set_name, '#' + item.number, variantLabel(item.variant)].filter(Boolean).join(' · '))}</small></div>
      <span>${item.qty > 1 ? '×' + item.qty : ''}</span></li>`).join('');
    return `<article class="trade-request${trade.status === 'new' ? ' is-new' : ''}">
      <header><b>${esc(trade.from_name)}</b>${trade.contact ? ` · ${contactHtml(trade.contact)}` : ''}
        <small>${esc(fmtDate(trade.created_at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} · ${esc(t('trades.via', { name: trade.share_name }))}${trade.status === 'new' ? ' · <strong>' + t('trades.new') + '</strong>' : ''}</small></header>
      ${trade.comment ? `<blockquote>${esc(trade.comment)}</blockquote>` : ''}
      <ul>${items}</ul>
      <p class="muted">${t('trades.total', { n: trade.items.reduce((sum, item) => sum + item.qty, 0) })}${value ? ' · ≈ ' + fmtMoney(value) : ''}</p>
      <div class="share-link"><button class="btn" data-trade-copy="${index}">${t('trades.copy')}</button>
        <button class="btn" data-trade-status="${index}">${t(trade.status === 'new' ? 'trades.markDone' : 'trades.markNew')}</button>
        <button class="btn" data-trade-delete="${index}">${t('trades.delete')}</button></div></article>`;
  }).join('') || `<p class="muted">${t('trades.none')}</p>`);
  const act = async (button, data) => {
    button.disabled = true;
    try { await request(data); await showTrades(box, request, copy, price); }
    catch (error) { button.disabled = false; button.title = error.message; }
  };
  box.querySelectorAll('[data-trade-copy]').forEach(button => button.onclick = () =>
    copy(tradeText(trades[Number(button.dataset.tradeCopy)]), t('trades.copied')));
  box.querySelectorAll('[data-trade-status]').forEach(button => button.onclick = () => {
    const trade = trades[Number(button.dataset.tradeStatus)];
    act(button, { op: 'tradeStatus', id: trade.id, status: trade.status === 'new' ? 'done' : 'new' });
  });
  box.querySelectorAll('[data-trade-delete]').forEach(button => button.onclick = () =>
    act(button, { op: 'tradeDelete', id: trades[Number(button.dataset.tradeDelete)].id }));
}

export async function openSharing(openDlg, copy, ownedCards, price) {
  openDlg(`<div class="share-heading"><h2>${t('share.title')}</h2>
    <button class="icon-btn" type="button" aria-label="${t('common.close')}" onclick="closeDlg()">×</button></div>
    <section id="sharePanel"></section>`);
  const panel = document.querySelector('#sharePanel');
  const message = text => { panel.textContent = text; };
  if (!navigator.onLine) return message(t('net.offline'));
  message(t('common.loadingShort'));
  try {
    const request = await shareConnection();
    if (!request) return message(t('share.connect'));
    const cards = ownedCards.filter(r => r.uid);
    panel.innerHTML = `<form>
      <fieldset><legend>${t('share.scope')}</legend><div class="share-options">
        <label><input type="radio" name="scope" value="all" checked><span>${t('share.all')}</span></label>
        <label><input type="radio" name="scope" value="selected"><span>${t('share.selected')}</span></label>
      </div></fieldset>
      <p class="muted share-note" data-visible>${esc(t('share.visible'))}</p>
      <button type="button" class="btn" hidden data-edit></button>
      <label>${t('share.name')}<input type="text" name="title" maxlength="100" aria-describedby="shareNameHint"></label>
      <small class="muted" id="shareNameHint">${esc(t('share.nameHint'))}</small>
      <label data-expiry hidden>${t('share.expires')}<select name="expires">
        <option value="">${esc(t('share.expiresNever'))}</option>
        ${EXPIRY_DAYS.map(n => `<option value="${n}">${esc(t('share.expiresDays', { n }))}</option>`).join('')}
      </select></label>
      <button class="btn primary" type="submit">${t('share.create')}</button></form>
      <div hidden data-picker></div><p role="status"></p><div class="share-ready" hidden></div><section class="share-trades" hidden></section><section class="share-library"><h3>${t('share.links')}</h3><div data-links></div></section>`;
    const form = panel.querySelector('form'), picker = panel.querySelector('[data-picker]');
    const status = panel.querySelector('[role=status]'), links = panel.querySelector('[data-links]');
    const selected = new Set(), ready = panel.querySelector('.share-ready');
    const edit = form.querySelector('[data-edit]'), library = panel.querySelector('.share-library');
    const tradesBox = panel.querySelector('.share-trades');
    function showPicker() {
      const before = new Set(selected);
      form.hidden = library.hidden = ready.hidden = tradesBox.hidden = true;
      status.textContent = '';
      picker.hidden = false;
      picker.classList.add('picker-open');
      picker.innerHTML = `<div data-grid></div><div class="picker-footer"><button type="button" class="btn" data-cancel>${t('common.cancel')}</button><span aria-live="polite"></span>
        <button type="button" class="btn primary">${t('share.next')}</button></div>`;
      const footer = picker.querySelector('.picker-footer'), next = footer.querySelector('.primary');
      function count() {
        next.disabled = !selected.size;
        footer.querySelector('span').textContent = t('share.chosen', { n: selected.size });
        edit.textContent = t('share.chosen', { n: selected.size });
      }
      showCards(picker.querySelector('[data-grid]'), cards, { selected, onPick: count, price, prices: !!price });
      count();
      footer.querySelector('[data-cancel]').onclick = () => {
        selected.clear();
        for (const id of before) selected.add(id);
        count();
        form.elements.scope.value = selected.size ? 'selected' : 'all';
        finish();
      };
      next.onclick = finish;
      function finish() {
        edit.hidden = !selected.size;
        picker.hidden = true;
        picker.classList.remove('picker-open');
        picker.replaceChildren();
        form.hidden = library.hidden = false;
        tradesBox.hidden = !tradesBox.childElementCount;
        (edit.hidden ? form.elements.scope[0] : edit).focus();
      }
    }
    form.onchange = event => {
      if (event.target.name !== 'scope') return;
      edit.hidden = form.elements.scope.value === 'all';
      if (!edit.hidden) showPicker();
    };
    edit.onclick = showPicker;
    let names = new Set();
    async function linkUrl(id, source, shortLinks) {
      const url = new URL(SITE_URL + '/shared');
      if (source.startsWith('d/')) {
        // A Drive link is always the short code: the direct form #d/<account>/<id> showed the account id to every recipient.
        if (!shortLinks) throw Error(t('share.unavailable'));
        const { code } = await request({ op: 'short', id });
        url.hash = code;
      } else if (source === 's/' + DEFAULT_SYNC_URL.split('/').at(-2)) {
        const bytes = id.replaceAll('-', '').match(/../g).map(pair => parseInt(pair, 16));
        url.hash = 's.' + btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').slice(0,22);
      } else {
        url.hash = source + '/' + id;
      }
      return url.href;
    }
    let expiry = false;
    async function refresh(createdId) {
      const { links: list, source, shortLinks, expiry: canExpire, reissue } = await request({ op: 'list' });
      // An older backend ignores expiry and reissue: their controls stay hidden.
      expiry = Boolean(canExpire);
      form.querySelector('[data-expiry]').hidden = !expiry;
      names = new Set(list.map(link => link.name));
      links.innerHTML = list.map((link, index) => `<div class="share-link"><b>${esc(link.name)}</b>
        ${link.expires ? `<small class="muted share-expiry">${esc(expiryLabel(link.expires))}</small>` : ''}
        <button class="btn" data-copy="${index}"${expired(link) ? ' disabled' : ''}>${t('common.copy')}</button>
        ${reissue ? `<button class="btn" data-reissue="${index}">${t('share.reissue')}</button>` : ''}
        <button class="btn" data-stop="${index}">${t('share.revoke')}</button></div>`).join('') || t('share.none');
      links.querySelectorAll('[data-reissue]').forEach(button => button.onclick = async () => {
        if (!confirm(t('share.reissueConfirm'))) return;
        button.disabled = true;
        try {
          const old = list[Number(button.dataset.reissue)].id;
          const { id } = await request({ op: 'reissue', id: old });
          if (ready.dataset.id === old) { ready.hidden = true; ready.replaceChildren(); }
          await refresh(id);
          status.textContent = t('share.reissued');
        } catch (error) { status.textContent = error.message; button.disabled = false; }
      });
      links.querySelectorAll('[data-copy]').forEach(button => button.onclick = async () => {
        const id = list[Number(button.dataset.copy)].id;
        button.disabled = true;
        try {
          copy(await linkUrl(id, source, shortLinks), t('share.copied'));
        } catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
      });
      links.querySelectorAll('[data-stop]').forEach(button => button.onclick = async () => {
        button.disabled = true;
        try {
          const id = list[Number(button.dataset.stop)].id;
          await request({ op: 'revoke', id });
          if (ready.dataset.id === id) { ready.hidden = true; ready.replaceChildren(); status.textContent = ''; }
          await refresh();
        } catch (error) { status.textContent = error.message; button.disabled = false; }
      });
      if (createdId) {
        const url = await linkUrl(createdId, source, shortLinks);
        ready.dataset.id = createdId;
        ready.innerHTML = `<a class="btn" target="_blank" rel="noopener noreferrer">${t('share.open')}</a>
          <button type="button" class="btn" data-copy-new>${t('common.copy')}</button>
          <button type="button" class="btn primary" data-send>${t('share.send')}</button>`;
        ready.querySelector('a').href = url;
        ready.querySelector('[data-copy-new]').onclick = () => copy(url, t('share.copied'));
        const send = ready.querySelector('[data-send]');
        send.hidden = !navigator.share;
        send.onclick = async () => {
          try { await navigator.share({ url }); }
          catch (error) { if (error.name !== 'AbortError') status.textContent = error.message; }
        };
        ready.hidden = false;
        ready.querySelector('a').focus();
      }
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const ids = form.elements.scope.value === 'all' ? null : [...selected];
      if (ids && !ids.length) { status.textContent = t('share.pick'); return; }
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        let name = form.elements.title.value.trim();
        if (!name) {
          const base = ids ? cards.find(card => card.uid === ids[0])?.name || t('share.selected') : t('share.all');
          const label = String(base).slice(0, 80) + (ids?.length > 1 ? ' +' + (ids.length - 1) : '');
          name = label;
          for (let n = 2; names.has(name); n++) name = label + ' (' + n + ')';
        }
        const days = Number(form.elements.expires.value) || null;
        const { id } = await request({ op: 'create', name, ids, ...(expiry && days ? { expiresDays: days } : {}) });
        selected.clear(); edit.hidden = ready.hidden = true;
        form.reset(); picker.hidden = true;
        status.textContent = t('share.created');
        track('share_created', { cards: ids ? ids.length : -1 });
        await refresh(id);
      } catch (error) { status.textContent = error.message; }
      finally { submit.disabled = false; }
    };
    await Promise.all([refresh(), showTrades(tradesBox, request, copy, price)]);
  } catch (error) { message(error.message); }
}
