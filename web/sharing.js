import { showCards } from './gallery.js';
import { esc, getMeta, setMeta } from './core.js';
import { t, fmtMoney, fmtDate } from './i18n.js';
import { DEFAULT_SYNC_URL, shareConnection, shareOwner } from './net.js';
import { SITE_URL } from './sync-url.js';
import { track } from './telemetry.js';
import { finishLabel } from './finishes.js';
import { qrSvg } from './qr.js';
import { mountOfflineShare } from './offline-share.js';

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

// ---------- Link QR codes and the offline link cache ----------
// The full URL of every link used on this device (created, copied or shown as a QR) stays in IndexedDB meta, so its QR opens
// offline. The list from the backend is the truth: a link missing from it (revoked, reissued) leaves the cache on the next refresh.
const LINK_CACHE = 'shareLinkCache';
async function cachedLinks(owner) {
  const saved = await getMeta(LINK_CACHE, null).catch(() => null);
  return owner && saved?.owner === owner && Array.isArray(saved.links) ? saved.links : [];
}
async function storeLinks(owner, links) {
  if (owner) await setMeta(LINK_CACHE, { owner, links }).catch(() => {});
}

const qrColors = () => {
  const style = getComputedStyle(document.documentElement);
  const token = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return { dark: token('--qr-dark', '#111418'), light: token('--qr-light', '#ffffff'), eye: token('--qr-eye', '#b72428') };
};

/** A PNG of the same styled code (12 px per module) for "Save image". */
export async function qrPng(url) {
  const svg = qrSvg(url, { colors: qrColors() });
  const side = Number(/viewBox="0 0 (\d+)/.exec(svg)[1]) * 12;
  const image = new Image();
  const src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side;
    canvas.getContext('2d').drawImage(image, 0, 0, side, side);
    return await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  } finally { URL.revokeObjectURL(src); }
}

/**
 * Shows the QR of one link in `box` (a section of the share panel) instead of the panel content; `back` restores the panel.
 * Only the link URL goes into the code. An expired link has no QR.
 */
function showQr(box, link, back) {
  if (expired(link)) return;
  let wake = null;
  box.innerHTML = `<div class="qr-frame">${qrSvg(link.url, { label: t('share.qrLabel', { name: link.name }) })}</div>
    <b class="qr-name">${esc(link.name)}</b>
    ${link.expires ? `<small class="muted">${esc(expiryLabel(link.expires))}</small>` : ''}
    <p class="qr-hint">${esc(t('share.qrHint'))}</p>
    <p class="qr-bright">${esc(t('share.qrBright'))}</p>
    <div class="qr-actions"><button type="button" class="btn" data-qr-back>${t('share.qrBack')}</button>
      <button type="button" class="btn" data-qr-full>${t('share.qrFull')}</button>
      <button type="button" class="btn" data-qr-save>${t('share.qrSave')}</button></div>`;
  box.hidden = false;
  box.dataset.id = link.id;
  const full = box.querySelector('[data-qr-full]');
  const leaveFull = async () => {
    box.classList.remove('qr-full');
    full.textContent = t('share.qrFull');
    wake?.release().catch(() => {});
    wake = null;
    if (document.fullscreenElement === box) await document.exitFullscreen().catch(() => {});
  };
  box.onclick = event => { if (box.classList.contains('qr-full') && event.target.closest('.qr-frame')) leaveFull(); };
  document.addEventListener('fullscreenchange', function sync() {
    if (!box.isConnected) return document.removeEventListener('fullscreenchange', sync);
    if (!document.fullscreenElement && box.classList.contains('qr-full')) leaveFull();
  });
  full.onclick = async () => {
    if (box.classList.contains('qr-full')) return leaveFull();
    box.classList.add('qr-full');
    full.textContent = t('common.close');
    // Real full screen where the browser allows it (not on iPhone: there the overlay alone covers the page); the screen stays on.
    await box.requestFullscreen?.().catch(() => {});
    wake = await navigator.wakeLock?.request('screen').catch(() => null) || null;
  };
  box.querySelector('[data-qr-save]').onclick = async () => {
    const png = await qrPng(link.url);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(png);
    a.download = 'poke-collection-qr.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  box.querySelector('[data-qr-back]').onclick = async () => {
    await leaveFull();
    hideQr(box);
    back();
  };
  box.querySelector('[data-qr-back]').focus();
}
function hideQr(box) {
  box.hidden = true;
  box.classList.remove('qr-full');
  delete box.dataset.id;
  box.replaceChildren();
}

/** Offline (or the backend is unreachable): the links cached on this device, with Copy and QR. */
function offlineLinks(panel, links, copy, note) {
  panel.innerHTML = `<p class="muted share-note">${esc(note)}</p><section class="share-library"><h3>${t('share.links')}</h3><div data-links></div></section>
    <section class="share-qr" hidden></section>`;
  const library = panel.querySelector('.share-library'), qr = panel.querySelector('.share-qr');
  panel.querySelector('[data-links]').innerHTML = links.map((link, index) => `<div class="share-link"><b>${esc(link.name)}</b>
    ${link.expires ? `<small class="muted share-expiry">${esc(expiryLabel(link.expires))}</small>` : ''}
    <button class="btn" data-copy="${index}"${expired(link) ? ' disabled' : ''}>${t('common.copy')}</button>
    <button class="btn" data-qr="${index}"${expired(link) ? ' disabled' : ''}>${t('share.qr')}</button></div>`).join('');
  panel.querySelectorAll('[data-copy]').forEach(button => button.onclick = () => copy(links[Number(button.dataset.copy)].url, t('share.copied')));
  panel.querySelectorAll('[data-qr]').forEach(button => button.onclick = () => {
    library.hidden = true;
    panel.querySelector('.share-note').hidden = true;
    showQr(qr, links[Number(button.dataset.qr)], () => {
      library.hidden = panel.querySelector('.share-note').hidden = false;
      button.focus();
    });
  });
}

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
    <section class="share-offline" id="shareOffline"></section>
    <section id="sharePanel"></section>`);
  // Offline sharing by animated QR needs no account and no network: it is mounted before the link panel checks either.
  mountOfflineShare(document.querySelector('#shareOffline'), { openDlg, ownedCards,
    reopen: () => openSharing(openDlg, copy, ownedCards, price) }).catch(() => {});
  const panel = document.querySelector('#sharePanel');
  const message = text => { panel.textContent = text; };
  const owner = await shareOwner().catch(() => null);
  const fallback = async text => {
    const cached = await cachedLinks(owner);
    if (cached.length) offlineLinks(panel, cached, copy, t('share.offlineLinks'));
    else message(text);
  };
  if (!navigator.onLine) return fallback(t('net.offline'));
  message(t('common.loadingShort'));
  let listed = false;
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
      <div hidden data-picker></div><p role="status"></p><div class="share-ready" hidden></div><section class="share-trades" hidden></section><section class="share-library"><h3>${t('share.links')}</h3><div data-links></div></section>
      <section class="share-qr" hidden></section>`;
    const form = panel.querySelector('form'), picker = panel.querySelector('[data-picker]');
    const status = panel.querySelector('[role=status]'), links = panel.querySelector('[data-links]');
    const selected = new Set(), ready = panel.querySelector('.share-ready');
    const edit = form.querySelector('[data-edit]'), library = panel.querySelector('.share-library');
    const tradesBox = panel.querySelector('.share-trades'), qrBox = panel.querySelector('.share-qr');
    let cache = await cachedLinks(owner);
    const remember = async (link, url) => {
      cache = [...cache.filter(row => row.id !== link.id), { id: link.id, url, name: link.name, expires: link.expires || null }];
      await storeLinks(owner, cache);
    };
    // The QR replaces the panel content (like the card picker) and Back restores it.
    async function openQr(link, url, button) {
      const shown = [form, library, ready, tradesBox].map(node => [node, node.hidden]);
      shown.forEach(([node]) => { node.hidden = true; });
      status.textContent = '';
      showQr(qrBox, { ...link, url }, () => {
        shown.forEach(([node, hidden]) => { node.hidden = hidden; });
        if (button?.isConnected) button.focus();
      });
    }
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
      listed = true;
      // Revoked, reissued or renamed elsewhere: the cache follows the backend list.
      const known = new Map(list.map(link => [link.id, link]));
      cache = cache.filter(row => known.has(row.id)).map(row => ({ ...row, name: known.get(row.id).name, expires: known.get(row.id).expires || null }));
      await storeLinks(owner, cache);
      if (qrBox.dataset.id && !known.has(qrBox.dataset.id)) { hideQr(qrBox); form.hidden = library.hidden = false; }
      links.innerHTML = list.map((link, index) => `<div class="share-link"><b>${esc(link.name)}</b>
        ${link.expires ? `<small class="muted share-expiry">${esc(expiryLabel(link.expires))}</small>` : ''}
        <button class="btn" data-copy="${index}"${expired(link) ? ' disabled' : ''}>${t('common.copy')}</button>
        <button class="btn" data-qr="${index}"${expired(link) ? ' disabled' : ''}>${t('share.qr')}</button>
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
          const link = list[Number(button.dataset.copy)], url = await linkUrl(id, source, shortLinks);
          copy(url, t('share.copied'));
          await remember(link, url);
        } catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
      });
      links.querySelectorAll('[data-qr]').forEach(button => button.onclick = async () => {
        const link = list[Number(button.dataset.qr)];
        if (expired(link)) return;
        button.disabled = true;
        try {
          const url = cache.find(row => row.id === link.id)?.url || await linkUrl(link.id, source, shortLinks);
          await remember(link, url);
          await openQr(link, url, button);
        } catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
      });
      links.querySelectorAll('[data-stop]').forEach(button => button.onclick = async () => {
        button.disabled = true;
        try {
          const id = list[Number(button.dataset.stop)].id;
          await request({ op: 'revoke', id });
          cache = cache.filter(row => row.id !== id);
          await storeLinks(owner, cache);
          if (ready.dataset.id === id) { ready.hidden = true; ready.replaceChildren(); status.textContent = ''; }
          await refresh();
        } catch (error) { status.textContent = error.message; button.disabled = false; }
      });
      if (createdId) {
        const url = await linkUrl(createdId, source, shortLinks);
        const created = list.find(link => link.id === createdId) || { id: createdId, name: '' };
        await remember(created, url);
        ready.dataset.id = createdId;
        ready.innerHTML = `<a class="btn" target="_blank" rel="noopener noreferrer">${t('share.open')}</a>
          <button type="button" class="btn" data-copy-new>${t('common.copy')}</button>
          <button type="button" class="btn" data-qr-new>${t('share.qr')}</button>
          <button type="button" class="btn primary" data-send>${t('share.send')}</button>`;
        ready.querySelector('a').href = url;
        ready.querySelector('[data-copy-new]').onclick = () => copy(url, t('share.copied'));
        const qrNew = ready.querySelector('[data-qr-new]');
        qrNew.onclick = () => openQr(created, url, qrNew);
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
  } catch (error) {
    // The backend is unreachable before the first list: the cached links still have their QR codes.
    if (listed) message(error.message);
    else await fallback(error.message);
  }
}
