import { esc, S } from './core.js';
import { t } from './i18n.js';
import { shareConnection } from './net.js';

export async function openSharing(openDlg, copy) {
  openDlg(`<h2>${t('share.title')}</h2><section id="sharePanel"></section>
    <div class="row end"><button class="btn" onclick="closeDlg()">${t('common.close')}</button></div>`);
  const panel = document.querySelector('#sharePanel');
  const message = text => { panel.textContent = text; };
  if (!navigator.onLine) return message(t('net.offline'));
  message(t('common.loadingShort'));
  try {
    const request = await shareConnection();
    if (!request) return message(t('share.connect'));
    const cards = S.cards.filter(r => r.qty > 0 && r.uid);
    panel.innerHTML = `<form><label>${t('share.name')}<input name="name" required maxlength="100"></label>
      <select aria-label="${t('share.scope')}" name="scope"><option value="all">${t('share.all')}</option>
      <option value="selected">${t('share.selected')}</option></select>
      <div hidden data-picker style="max-height:35vh;overflow:auto"></div>
      <button class="btn primary">${t('share.create')}</button></form>
      <p role="status"></p><h3>${t('share.links')}</h3><div data-links></div>`;
    const form = panel.querySelector('form'), picker = panel.querySelector('[data-picker]');
    const status = panel.querySelector('[role=status]'), links = panel.querySelector('[data-links]');
    form.elements.scope.onchange = () => {
      picker.hidden = form.elements.scope.value === 'all';
      if (!picker.hidden && !picker.childElementCount) picker.innerHTML = cards.map(r =>
        `<label style="display:block"><input type="checkbox" style="width:auto" value="${esc(r.uid)}">
        ${esc(r.name)} · ${esc(r.set_name)} #${esc(r.number)} · ${esc(r.variant)} ×${esc(r.qty)}</label>`).join('');
    };
    async function refresh() {
      const { links: list, source } = await request({ op: 'list' });
      links.innerHTML = list.map((link, index) => `<div class="row"><b>${esc(link.name)}</b>
        <button class="btn" data-copy="${index}">${t('common.copy')}</button>
        <button class="btn" data-stop="${index}">${t('share.revoke')}</button></div>`).join('') || t('share.none');
      links.querySelectorAll('[data-copy]').forEach(button => button.onclick = () => {
        const url = new URL('./shared.html', location.href);
        url.hash = source + '/' + list[Number(button.dataset.copy)].id;
        copy(url.href, t('share.copied'));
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
        await request({ op: 'create', name: form.elements.name.value.trim(), ids });
        form.reset(); picker.hidden = true;
        status.textContent = t('share.created');
        await refresh();
      } catch (error) { status.textContent = error.message; }
      finally { submit.disabled = false; }
    };
    await refresh();
  } catch (error) { message(error.message); }
}
