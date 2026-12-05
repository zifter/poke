import { esc, S } from './core.js';
import { t } from './i18n.js';
import { DEFAULT_SYNC_URL, shareConnection } from './net.js';

export async function openSharing(openDlg, copy) {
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
    const cards = S.cards.filter(r => r.qty > 0 && r.uid);
    panel.innerHTML = `<form>
      <fieldset><legend>${t('share.scope')}</legend><div class="share-options">
        <label><input type="radio" name="scope" value="all" checked><span>${t('share.all')}</span></label>
        <label><input type="radio" name="scope" value="selected"><span>${t('share.selected')}</span></label>
      </div></fieldset>
      <div hidden data-picker></div>
      <label>${t('share.name')}<input type="text" name="title" maxlength="100"></label>
      <button class="btn primary" type="submit">${t('share.create')}</button></form>
      <p role="status"></p><section class="share-library"><h3>${t('share.links')}</h3><div data-links></div></section>`;
    const form = panel.querySelector('form'), picker = panel.querySelector('[data-picker]');
    const status = panel.querySelector('[role=status]'), links = panel.querySelector('[data-links]');
    form.addEventListener('change', event => {
      if (event.target.name !== 'scope') return;
      picker.hidden = form.elements.scope.value === 'all';
      if (!picker.hidden && !picker.childElementCount) picker.innerHTML = cards.map(r =>
        `<label><input type="checkbox" value="${esc(r.uid)}">
        ${esc(r.name)} · ${esc(r.set_name)} #${esc(r.number)} · ${esc(r.variant)} ×${esc(r.qty)}</label>`).join('');
    });
    let names = new Set();
    async function refresh() {
      const { links: list, source, shortLinks } = await request({ op: 'list' });
      names = new Set(list.map(link => link.name));
      links.innerHTML = list.map((link, index) => `<div class="share-link"><b>${esc(link.name)}</b>
        <button class="btn" data-copy="${index}">${t('common.copy')}</button>
        <button class="btn" data-stop="${index}">${t('share.revoke')}</button></div>`).join('') || t('share.none');
      links.querySelectorAll('[data-copy]').forEach(button => button.onclick = async () => {
        const id = list[Number(button.dataset.copy)].id;
        const url = new URL('https://cards.zifter.dev/shared');
        button.disabled = true;
        try {
          if (shortLinks && source.startsWith('d/')) {
            const { code } = await request({ op: 'short', id });
            url.hash = code;
          } else if (source === 's/' + DEFAULT_SYNC_URL.split('/').at(-2)) {
            const bytes = id.replaceAll('-', '').match(/../g).map(pair => parseInt(pair, 16));
            url.hash = 's.' + btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').slice(0,22);
          } else {
            url.hash = source + '/' + id;
          }
          copy(url.href, t('share.copied'));
        } catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
      });
      links.querySelectorAll('[data-stop]').forEach(button => button.onclick = async () => {
        button.disabled = true;
        try {
          await request({ op: 'revoke', id: list[Number(button.dataset.stop)].id });
          await refresh();
        } catch (error) { status.textContent = error.message; button.disabled = false; }
      });
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const ids = picker.hidden ? null : [...picker.querySelectorAll(':checked')].map(input => input.value);
      if (ids && !ids.length) { status.textContent = t('share.pick'); return; }
      const submit = form.querySelector('button');
      submit.disabled = true;
      try {
        let name = form.elements.title.value.trim();
        if (!name) {
          const base = ids ? cards.find(card => card.uid === ids[0])?.name || t('share.selected') : t('share.all');
          const label = String(base).slice(0, 80) + (ids?.length > 1 ? ' +' + (ids.length - 1) : '');
          name = label;
          for (let n = 2; names.has(name); n++) name = label + ' (' + n + ')';
        }
        await request({ op: 'create', name, ids });
        form.reset(); picker.hidden = true;
        status.textContent = t('share.created');
        await refresh();
      } catch (error) { status.textContent = error.message; }
      finally { submit.disabled = false; }
    };
    await refresh();
  } catch (error) { message(error.message); }
}
