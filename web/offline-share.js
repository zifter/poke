// Offline, view-only collection sharing between two phones by an animated QR code: no network on either phone.
// The sender's cards become a compact snapshot (web/snapshot.js: card ids, variants, quantities, an optional title and
// the day) shown as a loop of fountain-coded frames (web/qr-transfer.js). The receiver scans them with the camera screen
// (web/camera.js), sees a read-only preview built from its own catalog and image cache, and may save it under a name.
// Saved friends' collections live in IndexedDB meta (friendCollections) — separate from the user's own collection, never synced.
import { t, fmtDate } from './i18n.js';
import { esc, getMeta, setMeta, S } from './core.js';
import { qrPlainSvg } from './qr.js';
import { makeFrames, Assembler } from './qr-transfer.js';
import { encodeSnapshot, decodeSnapshot, clipTitle } from './snapshot.js';
import { showCards } from './gallery.js';
import { openQrScanner } from './camera.js';

const FRIENDS = 'friendCollections';
const FRAME_MS = 150;
const IMAGE = /^https:\/\/(?:images\.pokemontcg\.io|images\.scrydex\.com|assets\.tcgdex\.net|tcgplayer-cdn\.tcgplayer\.com)\//i;

export const friendCollections = async () => {
  const list = await getMeta(FRIENDS, []).catch(() => []);
  return Array.isArray(list) ? list : [];
};
const saveFriends = list => setMeta(FRIENDS, list);
const copies = rows => rows.reduce((sum, row) => sum + row.qty, 0);
const dayLabel = day => fmtDate(day * 864e5, { day: 'numeric', month: 'short', year: 'numeric' });
const heading = title => `<div class="share-heading"><h2>${esc(title)}</h2>
  <button class="icon-btn" type="button" aria-label="${t('common.close')}" onclick="closeDlg()">×</button></div>`;

/** The "Without internet" block of the share dialog: show my cards, scan a friend's, saved friends' collections. */
export async function mountOfflineShare(box, { openDlg, ownedCards, reopen }) {
  box.innerHTML = `<h3>${t('offline.title')}</h3><p class="muted share-note">${esc(t('offline.intro'))}</p>
    <div class="share-link"><button type="button" class="btn" data-offline-show>${t('offline.show')}</button>
      <button type="button" class="btn" data-offline-scan>${t('offline.scan')}</button></div><div data-friends></div>`;
  box.querySelector('[data-offline-show]').onclick = () => showSender(openDlg, ownedCards, reopen);
  box.querySelector('[data-offline-scan]').onclick = () => scanFriendCollection(openDlg, reopen);
  await mountFriends(box.querySelector('[data-friends]'), { openDlg, reopen });
}

/** The friend's QR mode of the Scan screen: the same receiver and saved collections, without the sender. */
export async function mountFriendScan(box, { openDlg, reopen }) {
  // Laid out like the photo mode: the big button, then the note under it.
  box.innerHTML = `<button type="button" class="btn primary big-btn" data-offline-scan>${t('offline.scanFull')}</button>
    <div class="muted small" style="margin:8px 0 12px">${esc(t('offline.scanIntro'))}</div><div data-friends></div>`;
  box.querySelector('[data-offline-scan]').onclick = () => scanFriendCollection(openDlg, reopen);
  await mountFriends(box.querySelector('[data-friends]'), { openDlg, reopen });
}

/** Saved friends' collections: open (read-only preview) and delete. */
async function mountFriends(list, { openDlg, reopen }) {
  const friends = await friendCollections();
  list.replaceChildren();
  if (!friends.length) return;
  list.innerHTML = `<h4>${t('offline.friends')}</h4>` + friends.map((friend, index) => `<div class="share-link"><b>${esc(friend.name)}</b>
    <small class="muted share-expiry">${esc(t('offline.cards', { n: copies(friend.rows) }) + ' · ' + t('offline.asOf', { date: dayLabel(friend.day) }))}</small>
    <button type="button" class="btn" data-friend-open="${index}">${t('offline.open')}</button>
    <button type="button" class="btn" data-friend-delete="${index}">${t('common.delete')}</button></div>`).join('');
  list.querySelectorAll('[data-friend-open]').forEach(button => button.onclick = () =>
    showPreview(openDlg, friends[Number(button.dataset.friendOpen)], { saved: true, reopen }));
  list.querySelectorAll('[data-friend-delete]').forEach(button => button.onclick = async () => {
    if (!confirm(t('offline.deleteConfirm'))) return;
    const id = friends[Number(button.dataset.friendDelete)].id;
    await saveFriends((await friendCollections()).filter(friend => friend.id !== id));
    await mountFriends(list, { openDlg, reopen });
  });
}

// ---------- the sender ----------
function showSender(openDlg, ownedCards, reopen) {
  const cards = ownedCards.filter(row => row.uid && row.qty > 0);
  openDlg(heading(t('offline.show')) + `<section id="offlinePanel"></section>`);
  const panel = document.querySelector('#offlinePanel');
  if (!cards.length) {
    panel.innerHTML = `<p class="muted">${t('offline.noCards')}</p><button type="button" class="btn" data-back>${t('share.qrBack')}</button>`;
    panel.querySelector('[data-back]').onclick = reopen;
    return;
  }
  const selected = new Set();
  // Not a <form>: the card picker inside is a gallery <form> of its own, and forms do not nest.
  panel.innerHTML = `<div class="offline-form">
    <fieldset><legend>${t('share.scope')}</legend><div class="share-options">
      <label><input type="radio" name="scope" value="all" checked><span>${t('share.all')}</span></label>
      <label><input type="radio" name="scope" value="selected"><span>${t('share.selected')}</span></label>
    </div></fieldset>
    <div data-picker hidden></div><p class="muted share-note" data-chosen hidden></p>
    <label>${t('offline.titleLabel')}<input type="text" name="title" maxlength="40" autocomplete="off"></label>
    <p class="muted share-note">${esc(t('offline.visible'))}</p>
    <div class="share-link"><button type="button" class="btn" data-back>${t('share.qrBack')}</button>
      <button class="btn primary" type="button" data-make>${t('offline.make')}</button></div></div>
    <p role="status"></p><section class="share-qr" hidden></section>`;
  const form = panel.querySelector('.offline-form'), picker = panel.querySelector('[data-picker]');
  const chosen = panel.querySelector('[data-chosen]'), status = panel.querySelector('[role=status]');
  const count = () => { chosen.textContent = t('share.chosen', { n: selected.size }); };
  form.querySelector('[data-back]').onclick = reopen;
  const scope = () => form.querySelector('[name=scope]:checked').value, titleInput = form.querySelector('[name=title]');
  form.onchange = event => {
    if (event.target.name !== 'scope') return;
    const pick = scope() === 'selected';
    picker.hidden = chosen.hidden = !pick;
    if (pick && !picker.childElementCount) showCards(picker, cards, { selected, onPick: count, prices: false });
    count();
  };
  titleInput.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); make(); } };
  form.querySelector('[data-make]').onclick = make;
  async function make() {
    const rows = scope() === 'all' ? cards : cards.filter(card => selected.has(card.uid));
    if (!rows.length) { status.textContent = t('share.pick'); return; }
    let frames;
    try {
      const message = await encodeSnapshot({ title: titleInput.value, rows });
      frames = makeFrames(message);
    } catch (error) { status.textContent = error instanceof RangeError ? t('offline.tooBig') : error.message; return; }
    const title = clipTitle(titleInput.value);
    form.hidden = true;
    status.textContent = '';
    showFrames(panel.querySelector('.share-qr'), frames, { title, cards: copies(rows), back: () => { form.hidden = false; } });
  }
}

function showFrames(box, frames, { title, cards, back }) {
  box.hidden = false;
  box.innerHTML = `<div class="qr-frame" data-frames="${frames.count}"></div>
    ${title ? `<b class="qr-name">${esc(title)}</b>` : ''}
    <p class="qr-hint">${esc(t('offline.cards', { n: cards }) + ' · ' + t('offline.parts', { n: frames.count }))}</p>
    <p class="qr-hint">${esc(t('offline.hold'))}</p>
    <p class="qr-bright">${esc(t('share.qrBright'))}</p>
    <div class="qr-actions"><button type="button" class="btn" data-qr-back>${t('share.qrBack')}</button>
      <button type="button" class="btn" data-qr-full>${t('share.qrFull')}</button></div>`;
  const frame = box.querySelector('.qr-frame'), full = box.querySelector('[data-qr-full]');
  let seq = 0, timer = 0, wake = null;
  const label = t('offline.qrLabel');
  const draw = () => {
    if (!box.isConnected || box.hidden) return stop();
    frame.innerHTML = qrPlainSvg(frames.frame(seq), { label });
    frame.dataset.seq = String(seq);
    seq++;
    // One fragment: a still code; otherwise the loop runs on with fresh combinations (any K of them rebuild the message).
    if (frames.count > 1) timer = setTimeout(draw, FRAME_MS);
  };
  const leaveFull = async () => {
    box.classList.remove('qr-full');
    full.textContent = t('share.qrFull');
    if (document.fullscreenElement === box) await document.exitFullscreen().catch(() => {});
  };
  const stop = () => {
    clearTimeout(timer);
    wake?.release().catch(() => {});
    wake = null;
  };
  navigator.wakeLock?.request('screen').then(lock => { wake = lock; }).catch(() => {});
  full.onclick = async () => {
    if (box.classList.contains('qr-full')) return leaveFull();
    box.classList.add('qr-full');
    full.textContent = t('common.close');
    await box.requestFullscreen?.().catch(() => {});
  };
  document.addEventListener('fullscreenchange', function sync() {
    if (!box.isConnected) return document.removeEventListener('fullscreenchange', sync);
    if (!document.fullscreenElement && box.classList.contains('qr-full')) leaveFull();
  });
  box.querySelector('[data-qr-back]').onclick = async () => {
    stop();
    await leaveFull();
    box.hidden = true;
    box.replaceChildren();
    back();
  };
  draw();
  box.querySelector('[data-qr-back]').focus();
}

// ---------- the receiver ----------
/** The animated-QR receiver: the scanner screen, then a read-only preview (or an error) in the dialog; reopen() goes back. */
export function scanFriendCollection(openDlg, reopen) {
  const assembler = new Assembler();
  let done = null, warned = false;
  const scanner = openQrScanner({
    hint: t('offline.scanning'),
    onClose: () => {
      done?.then(snapshot => snapshot.error ? showError(openDlg, snapshot.error, reopen) : showPreview(openDlg, snapshot, { reopen }));
    },
    onText: text => {
      let result;
      try { result = assembler.push(text); } catch { scanner.say(t('offline.newer')); return false; }
      if (result.state === 'ignored') {
        if (!warned) { warned = true; scanner.say(t('offline.bad')); }
        return false;
      }
      if (result.state === 'progress') { scanner.say(t('offline.progress', { k: result.have, n: result.count })); return false; }
      done = decodeSnapshot(result.message).catch(error => ({ error: t(error.message === 'newer' ? 'offline.newer' : 'offline.bad') }));
      return true;
    },
  });
}

function showError(openDlg, text, reopen) {
  openDlg(heading(t('offline.scan')) + `<p class="notice">${esc(text)}</p>
    <div class="share-link"><button type="button" class="btn" data-back>${t('share.qrBack')}</button></div>`);
  document.querySelector('#dlgBody [data-back]').onclick = reopen;
}

/** Snapshot rows as gallery tiles from this device's catalog; cards it does not know yet keep their id. */
export function previewCards(rows) {
  return rows.map(row => {
    const card = S.byId.get(row.card_id);
    const at = row.card_id.lastIndexOf('-');
    return { uid: row.card_id + '|' + row.variant, card_id: row.card_id, variant: row.variant, qty: row.qty,
      name: card?.name || t('offline.unknown', { id: row.card_id }), set_name: card?.set_name || (at > 0 ? row.card_id.slice(0, at) : ''),
      number: card?.number || row.card_id.slice(at + 1), image: card?.image || '' };
  });
}

function showPreview(openDlg, snapshot, { saved = false, reopen }) {
  const name = saved ? snapshot.name : snapshot.title || t('offline.previewTitle');
  openDlg(heading(name) + `<section id="offlinePreview" class="offline-preview">
    <p class="muted">${esc(t('offline.cards', { n: copies(snapshot.rows) }) + ' · ' + t('offline.asOf', { date: dayLabel(snapshot.day) }))}</p>
    <p class="muted share-note">${esc(t(saved ? 'offline.savedNote' : 'offline.readOnly'))}</p>
    ${saved ? '' : `<form class="offline-save"><label>${t('offline.saveName')}<input type="text" name="name" maxlength="60" required></label>
      <button class="btn primary" type="submit">${t('common.save')}</button></form>`}
    <details class="offline-images"><summary>${t('offline.images')}</summary><div data-images></div></details>
    <p role="status"></p><div data-gallery></div>
    <div class="share-link"><button type="button" class="btn" data-back>${t('share.qrBack')}</button></div></section>`);
  const root = document.querySelector('#offlinePreview'), status = root.querySelector('[role=status]');
  const cards = previewCards(snapshot.rows);
  showCards(root.querySelector('[data-gallery]'), cards, { prices: false });
  root.querySelector('[data-back]').onclick = reopen;
  const form = root.querySelector('.offline-save');
  if (form) {
    form.elements.name.value = snapshot.title || t('offline.previewTitle');
    form.onsubmit = async event => {
      event.preventDefault();
      const label = form.elements.name.value.trim() || t('offline.previewTitle');
      const friends = await friendCollections();
      friends.push({ id: crypto.randomUUID(), name: label.slice(0, 60), title: snapshot.title, day: snapshot.day, savedAt: Date.now(),
        rows: snapshot.rows.map(({ card_id, variant, qty }) => ({ card_id, variant, qty })) });
      await saveFriends(friends);
      form.querySelector('[type=submit]').disabled = form.elements.name.disabled = true;
      status.textContent = t('offline.saved');
    };
  }
  setupImages(root.querySelector('[data-images]'), cards);
}

// ---------- optional image pre-cache: the cards of this collection, or whole sets, into the service worker image cache ----------
function setupImages(box, cards) {
  const sets = new Map();
  for (const card of cards) {
    const set = card.card_id.slice(0, card.card_id.lastIndexOf('-'));
    if (S.byId.get(card.card_id)?.set_id === set && !sets.has(set)) sets.set(set, S.byId.get(card.card_id).set_name || set);
  }
  const own = [...new Set(cards.map(card => card.image).filter(src => IMAGE.test(src)))];
  const groups = [{ label: t('offline.imagesAll', { n: own.length }), urls: () => own },
    ...[...sets].map(([set, label]) => {
      const urls = () => [...new Set(S.catalog.filter(card => card.set_id === set).map(card => card.image).filter(src => IMAGE.test(src)))];
      return { label: t('offline.imagesSet', { set: label, n: urls().length }), urls };
    })];
  box.innerHTML = `<p class="muted share-note">${esc(t('offline.imagesHint'))}</p>` + groups.map((group, index) =>
    `<div class="share-link"><span>${esc(group.label)}</span><button type="button" class="btn" data-precache="${index}">${t('offline.imagesSave')}</button></div>`).join('')
    + '<p role="status" data-image-status></p>';
  const status = box.querySelector('[data-image-status]');
  box.querySelectorAll('[data-precache]').forEach(button => button.onclick = async () => {
    if (!navigator.onLine) { status.textContent = t('offline.imagesOffline'); return; }
    button.disabled = true;
    const n = await precache(groups[Number(button.dataset.precache)].urls(), (k, total) => { status.textContent = t('offline.imagesProgress', { k, n: total }); });
    status.textContent = t('offline.imagesDone', { n });
    button.disabled = false;
  });
}

/** Requests the images through the service worker, which keeps them in its card image cache; skips cached ones. */
export async function precache(urls, progress = () => {}) {
  const cache = await caches.open('card-images').catch(() => null);
  const missing = [];
  for (const url of urls) if (!await cache?.match(url, { ignoreVary: true })) missing.push(url);
  const total = missing.length;
  let done = 0, saved = 0;
  const worker = async () => {
    while (missing.length) {
      const url = missing.shift();
      try {
        const response = await fetch(url, { mode: 'no-cors', credentials: 'omit' });
        if (response.ok || response.type === 'opaque') saved++;
      } catch { /* the next one */ }
      progress(++done, total);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return urls.length - total + saved;
}
