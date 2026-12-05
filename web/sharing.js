import { showCards } from './gallery.js';
import { esc } from './core.js';
import { t } from './i18n.js';
import { DEFAULT_SYNC_URL, shareConnection } from './net.js';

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
      <button type="button" class="btn" hidden data-edit></button>
      <label>${t('share.name')}<input type="text" name="title" maxlength="100"></label>
      <button class="btn primary" type="submit">${t('share.create')}</button></form>
      <div hidden data-picker></div><p role="status"></p><div class="share-ready" hidden></div><section class="share-library"><h3>${t('share.links')}</h3><div data-links></div></section>`;
    const form = panel.querySelector('form'), picker = panel.querySelector('[data-picker]');
    const status = panel.querySelector('[role=status]'), links = panel.querySelector('[data-links]');
    const selected = new Set(), ready = panel.querySelector('.share-ready');
    const edit = form.querySelector('[data-edit]'), library = panel.querySelector('.share-library');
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
      showCards(picker.querySelector('[data-grid]'), cards, { selected, onPick: count, price });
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
      const url = new URL('https://cards.zifter.dev/shared');
      if (shortLinks && source.startsWith('d/')) {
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
    async function refresh(createdId) {
      const { links: list, source, shortLinks } = await request({ op: 'list' });
      names = new Set(list.map(link => link.name));
      links.innerHTML = list.map((link, index) => `<div class="share-link"><b>${esc(link.name)}</b>
        <button class="btn" data-copy="${index}">${t('common.copy')}</button>
        <button class="btn" data-stop="${index}">${t('share.revoke')}</button></div>`).join('') || t('share.none');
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
        const { id } = await request({ op: 'create', name, ids });
        selected.clear(); edit.hidden = ready.hidden = true;
        form.reset(); picker.hidden = true;
        status.textContent = t('share.created');
        await refresh(id);
      } catch (error) { status.textContent = error.message; }
      finally { submit.disabled = false; }
    };
    await refresh();
  } catch (error) { message(error.message); }
}
