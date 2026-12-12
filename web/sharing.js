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
// A dropped connection rejects fetch with a TypeError ("Failed to fetch", "Load failed"), the request timeout with an
// AbortError; a built-in error is never shown raw. Errors thrown by the app (Error) already carry a localized message.
const offlineError = error => error?.name === 'TypeError' || error?.name === 'AbortError';
const errorText = error => offlineError(error) ? t('share.noConnection')
  : error?.name === 'Error' ? error.message : t('drive.unavailable');
/** Shows `text` in `box` with a Retry button that calls `again`. */
function retryIn(box, text, again) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn';
  button.dataset.retry = '';
  button.textContent = t('common.retry');
  button.onclick = again;
  box.replaceChildren(text + ' ', button);
}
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
  panel.innerHTML = `<p class="muted share-note">${esc(note)}</p><section class="share-library"><div data-links></div></section>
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
  const button = document.querySelector('#homeTrades');
  if (!button) return;
  button.querySelector('.trade-badge')?.remove();
  if (!n) return;
  const badge = document.createElement('span');
  badge.className = 'trade-badge';
  badge.textContent = n;
  badge.title = badge.ariaLabel = t('trades.newCount', { n });
  button.append(badge);
}

/** The number of new trade requests on the Collection inbox; offline or without sync — nothing. */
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
  catch { box.textContent = t('share.unavailable'); return; }
  trades = trades || [];
  const fresh = trades.filter(trade => trade.status === 'new').length;
  tradeCount = { at: Date.now(), promise: Promise.resolve(fresh) };
  paintBadge(fresh);
  box.hidden = false;
  box.innerHTML = (trades.map((trade, index) => {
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

function shareScreen(openDlg, title, back) {
  openDlg(`<div class="share-heading">
    ${back ? `<button class="icon-btn" type="button" data-share-back aria-label="${esc(t('share.qrBack'))}">‹</button>` : ''}
    <h2 tabindex="-1">${esc(title)}</h2>
    <button class="icon-btn" type="button" aria-label="${t('common.close')}" onclick="closeDlg()">×</button></div>
    <section id="sharePanel"></section>`);
  const heading = document.querySelector('#dlgBody .share-heading');
  if (back) heading.querySelector('[data-share-back]').onclick = back;
  heading.querySelector('h2').focus();
  return document.querySelector('#sharePanel');
}

export async function openTrades(openDlg, copy, price) {
  const box = shareScreen(openDlg, t('trades.title'));
  box.className = 'share-trades';
  if (!navigator.onLine) { box.textContent = t('net.offline'); return; }
  box.textContent = t('common.loadingShort');
  try {
    const request = await shareConnection();
    if (request) await showTrades(box, request, copy, price);
    else box.textContent = t('share.connect');
  } catch { box.textContent = t('share.unavailable'); }
}

const choices = [
  ['new', 'share.link', 'share.linkHint', 'M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2'],
  ['near', 'offline.title', 'share.nearHint', 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h4v4h-7z'],
  ['links', 'share.links', 'share.linksHint', 'M3 6h18M3 12h18M3 18h18'],
];

export async function openSharing(openDlg, copy, ownedCards, price) {
  const menu = shareScreen(openDlg, t('share.title'));
  const owner = await shareOwner().catch(() => null);
  if (!menu.closest('dialog[open]')) return;
  const back = () => openSharing(openDlg, copy, ownedCards, price);
  function nearby() {
    const box = shareScreen(openDlg, t('offline.title'), owner && back);
    box.className = 'share-offline';
    mountOfflineShare(box, { openDlg, ownedCards, reopen: nearby }).catch(() => {});
  }
  if (!owner) return nearby();
  menu.innerHTML = choices.map(([mode, label, hint, path]) => `<button type="button" class="share-choice" data-share="${mode}"
    ${mode === 'new' && !navigator.onLine ? 'disabled' : ''}>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="${path}"/></svg>
    <span>${esc(t(label))}<small>${esc(t(mode === 'new' && !navigator.onLine ? 'net.offline' : hint))}</small></span>
    <span aria-hidden="true">›</span></button>`).join('');
  for (const button of menu.querySelectorAll('[data-share]')) button.onclick = () => {
    const mode = button.dataset.share;
    if (mode === 'near') return nearby();
    const library = mode === 'links';
    const panel = shareScreen(openDlg, t(library ? 'share.links' : 'share.link'), back);
    mountLinks(panel, owner, library, copy, ownedCards, price);
  };
}

async function mountLinks(panel, owner, browsing, copy, ownedCards, price) {
  const message = text => { panel.textContent = text; };
  const fallback = async text => {
    const cached = await cachedLinks(owner);
    if (browsing && cached.length) offlineLinks(panel, cached, copy, t('share.offlineLinks'));
    else message(text);
  };
  if (!navigator.onLine) return fallback(t('net.offline'));
  message(t('common.loadingShort'));
  let listed = false;
  try {
    const request = await shareConnection();
    if (!request) return message(t('share.connect'));
    const cards = ownedCards.filter(r => r.uid);
    panel.innerHTML = `<form hidden>
      <fieldset><legend>${t('share.scope')}</legend><div class="share-options">
        <label><input type="radio" name="scope" value="all" checked><span>${t('share.all')}</span></label>
        <label><input type="radio" name="scope" value="selected"><span>${t('share.selected')}</span></label>
      </div></fieldset>
      <details class="share-note muted" data-visible>
        <summary>${esc(t('share.audience'))} <span>${t('share.details')}</span></summary>
        ${esc(t('share.visible'))}</details>
      <button type="button" class="btn" hidden data-edit></button>
      <details data-settings><summary>${t('share.settings')} <small class="muted"></small></summary>
      <label>${t('share.name')}<input type="text" name="title" maxlength="100" aria-describedby="shareNameHint"></label>
      <small class="muted" id="shareNameHint">${esc(t('share.nameHint'))}</small>
      <label data-expiry hidden>${t('share.expires')}<select name="expires">
        <option value="">${esc(t('share.expiresNever'))}</option>
        ${EXPIRY_DAYS.map(n => `<option value="${n}">${esc(t('share.expiresDays', { n }))}</option>`).join('')}
      </select></label></details>
      <button class="btn primary" type="submit">${t('share.create')}</button></form>
      <div hidden data-picker></div><p role="status"></p><div class="share-ready" hidden></div><section class="share-library" hidden><div data-links></div></section>
      <section class="share-qr" hidden></section>`;
    const form = panel.querySelector('form'), picker = panel.querySelector('[data-picker]');
    const status = panel.querySelector('[role=status]'), links = panel.querySelector('[data-links]');
    const selected = new Set(), ready = panel.querySelector('.share-ready');
    const edit = form.querySelector('[data-edit]'), library = panel.querySelector('.share-library');
    const qrBox = panel.querySelector('.share-qr');
    let cache = await cachedLinks(owner);
    const remember = async (link, url) => {
      cache = [...cache.filter(row => row.id !== link.id), { id: link.id, url, name: link.name, expires: link.expires || null }];
      await storeLinks(owner, cache);
    };
    // The QR replaces the panel content (like the card picker) and Back restores it.
    async function openQr(link, url, button) {
      const shown = [form, library, ready].map(node => [node, node.hidden]);
      shown.forEach(([node]) => { node.hidden = true; });
      status.textContent = '';
      showQr(qrBox, { ...link, url }, () => {
        shown.forEach(([node, hidden]) => { node.hidden = hidden; });
        if (button?.isConnected) button.focus();
      });
    }
    function showPicker() {
      const before = new Set(selected);
      form.hidden = library.hidden = ready.hidden = true;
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
        form.hidden = false;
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
    const settings = form.querySelector('[data-settings]');
    const summary = settings.querySelector('small');
    let expiry = false;
    function summarize() {
      summary.textContent = [form.elements.title.value.trim(), expiry ? t('share.expires') + ' · ' +
        form.elements.expires.selectedOptions[0].textContent : ''].filter(Boolean).join(' · ');
    }
    settings.oninput = summarize;
    async function refresh(createdId) {
      const { links: list, source, shortLinks, expiry: canExpire, reissue } = await request({ op: 'list' });
      // An older backend ignores expiry and reissue: their controls stay hidden.
      expiry = Boolean(canExpire);
      form.querySelector('[data-expiry]').hidden = !expiry;
      summarize();
      form.hidden = browsing;
      library.hidden = !browsing;
      names = new Set(list.map(link => link.name));
      listed = true;
      // Revoked, reissued or renamed elsewhere: the cache follows the backend list.
      const known = new Map(list.map(link => [link.id, link]));
      cache = cache.filter(row => known.has(row.id)).map(row => ({ ...row, name: known.get(row.id).name, expires: known.get(row.id).expires || null }));
      await storeLinks(owner, cache);
      links.innerHTML = list.map((link, index) => `<div class="share-link">
        <button class="share-item" data-qr="${index}"${expired(link) ? ' disabled' : ''}><b>${esc(link.name)}</b>
          ${link.expires ? `<small class="muted share-expiry">${esc(expiryLabel(link.expires))}</small>` : ''}</button>
        <details><summary aria-label="${esc(t('share.settings') + ' · ' + link.name)}">•••</summary>
          ${reissue ? `<button class="btn" data-reissue="${index}">${t('share.reissue')}</button>` : ''}
          <button class="btn" data-stop="${index}">${t('share.revoke')}</button></details></div>`).join('') || t('share.none');
      links.querySelectorAll('[data-reissue]').forEach(button => button.onclick = async () => {
        if (!confirm(t('share.reissueConfirm'))) return;
        button.disabled = true;
        try {
          const old = list[Number(button.dataset.reissue)].id;
          const { id } = await request({ op: 'reissue', id: old });
          if (ready.dataset.id === old) { ready.hidden = true; ready.replaceChildren(); }
          await refresh(id);
          status.textContent = t('share.reissued');
        } catch (error) { status.textContent = errorText(error); button.disabled = false; }
      });
      links.querySelectorAll('[data-qr]').forEach(button => button.onclick = async () => {
        const link = list[Number(button.dataset.qr)];
        if (expired(link)) return;
        button.disabled = true;
        try {
          const url = cache.find(row => row.id === link.id)?.url || await linkUrl(link.id, source, shortLinks);
          await remember(link, url);
          showReady(link, url);
        } catch (error) { status.textContent = errorText(error); }
        finally { button.disabled = false; }
      });
      links.querySelectorAll('[data-stop]').forEach(button => button.onclick = async () => {
        if (!confirm(t('share.revokeConfirm'))) return;
        button.disabled = true;
        try {
          const id = list[Number(button.dataset.stop)].id;
          await request({ op: 'revoke', id });
          cache = cache.filter(row => row.id !== id);
          await storeLinks(owner, cache);
          if (ready.dataset.id === id) { ready.hidden = true; ready.replaceChildren(); status.textContent = ''; }
          await refresh();
        } catch (error) { status.textContent = errorText(error); button.disabled = false; }
      });
      if (createdId) {
        const url = await linkUrl(createdId, source, shortLinks);
        const created = list.find(link => link.id === createdId) || { id: createdId, name: '' };
        await remember(created, url);
        showReady(created, url);
      }
    }
    function showReady(link, url) {
      if (expired(link)) { status.textContent = t('share.expired'); return; }
      form.hidden = library.hidden = true;
      ready.dataset.id = link.id;
      ready.innerHTML = `<button type="button" data-qr-new aria-label="${esc(t('share.qrFull'))}">
          ${qrSvg(url, { label: t('share.qrLabel', { name: link.name }) })}</button>
        <b>${esc(link.name)}</b>${link.expires ? `<small class="muted">${esc(expiryLabel(link.expires))}</small>` : ''}
        <button type="button" class="btn primary" data-send>${t('share.send')}</button>
        <button type="button" class="btn" data-copy-new>${t('common.copy')}</button>
        <a target="_blank" rel="noopener noreferrer">${t('share.open')}</a>
        ${browsing ? `<button class="btn" data-return>${t('share.links')}</button>` : ''}`;
      ready.querySelector('a').href = url;
      ready.querySelector('[data-copy-new]').onclick = () => copy(url, t('share.copied'));
      const qrNew = ready.querySelector('[data-qr-new]');
      qrNew.onclick = () => openQr(link, url, qrNew);
      const send = ready.querySelector('[data-send]');
      send.hidden = !navigator.share;
      send.onclick = async () => {
        try { await navigator.share({ url }); }
        catch (error) { if (error.name !== 'AbortError') status.textContent = error.message; }
      };
      if (browsing) ready.querySelector('[data-return]').onclick = () => {
        ready.hidden = true;
        library.hidden = false;
        status.textContent = '';
        library.querySelector('[data-qr]')?.focus();
      };
      ready.hidden = false;
      qrNew.focus();
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const ids = form.elements.scope.value === 'all' ? null : [...selected];
      if (ids && !ids.length) { status.textContent = t('share.pick'); return; }
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      let id;
      try {
        let name = form.elements.title.value.trim();
        if (!name) {
          const base = ids ? cards.find(card => card.uid === ids[0])?.name || t('share.selected') : t('share.all');
          const label = String(base).slice(0, 80) + (ids?.length > 1 ? ' +' + (ids.length - 1) : '');
          name = label;
          for (let n = 2; names.has(name); n++) name = label + ' (' + n + ')';
        }
        const days = Number(form.elements.expires.value) || null;
        ({ id } = await request({ op: 'create', name, ids, ...(expiry && days ? { expiresDays: days } : {}) }));
      } catch (error) {
        // The form keeps its state: Retry sends the same link again.
        return retryIn(status, errorText(error), () => form.requestSubmit());
      } finally { submit.disabled = false; }
      selected.clear(); edit.hidden = ready.hidden = true;
      form.reset(); picker.hidden = true;
      track('share_created', { cards: ids ? ids.length : -1 });
      // The link exists now: Retry only reloads the list, it never creates a second link.
      const show = async () => {
        status.textContent = t('share.created');
        try { await refresh(id); } catch (error) { retryIn(status, errorText(error), show); }
      };
      await show();
    };
    await refresh();
  } catch (error) {
    // The backend is unreachable before the first list: the cached links still have their QR codes.
    const text = errorText(error);
    const cached = !listed && browsing && (await cachedLinks(owner)).length;
    if (cached) await fallback(text);
    else retryIn(panel, text, () => mountLinks(panel, owner, browsing, copy, ownedCards, price));
  }
}
