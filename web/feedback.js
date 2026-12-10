// Обратная связь: «На каком языке ваши карты?» + свободный текст. Ответ привязан к случайному id устройства,
// не связанному с коллекцией и аккаунтом (meta.feedbackId): повторная отправка заменяет прежний ответ, а не
// добавляет новый — так сервер считает людей, а не нажатия. Решение владельца 2026-12-10: карты пока английские,
// поддержку другой печати решаем по этим ответам.
import { t, lang } from './i18n.js';
import { getMeta, setMeta, esc } from './core.js';

export const CARD_LANGS = ['en', 'de', 'fr', 'it', 'es', 'pt', 'ja', 'other'];

export function feedbackHtml(previous) {
  const chosen = new Set(previous?.langs || []);
  return `<h3>${t('feedback.title')}</h3>
    <form id="feedbackForm">
      <fieldset class="feedback-langs"><legend>${t('feedback.cardLang')}</legend>
        ${CARD_LANGS.map(code => `<label class="chip-check"><input type="checkbox" name="lang" value="${code}"${chosen.has(code) ? ' checked' : ''}> ${t('feedback.lang.' + code)}</label>`).join('')}
        <div class="muted small">${t('feedback.cardLangHint')}</div>
      </fieldset>
      <label class="feedback-text"><span>${t('feedback.textLabel')}</span>
        <textarea name="text" rows="4" maxlength="2000" placeholder="${esc(t('feedback.textHint'))}"></textarea></label>
      <p class="muted small">${t('feedback.privacy')}</p>
      <p class="muted small" id="feedbackStatus" role="status"></p>
      <div class="row end"><button type="button" class="btn" data-feedback-close>${t('common.close')}</button>
        <button class="btn primary">${t('feedback.send')}</button></div>
    </form>`;
}

async function feedbackId() {
  let id = await getMeta('feedbackId', '');
  if (!id) { id = crypto.randomUUID(); await setMeta('feedbackId', id); }
  return id;
}

// Привязать обработчики к уже показанной форме. close — закрыть диалог.
export async function bindFeedback(root, close) {
  const form = root.querySelector('#feedbackForm');
  const status = root.querySelector('#feedbackStatus');
  root.querySelector('[data-feedback-close]').onclick = close;
  form.onsubmit = async event => {
    event.preventDefault();
    const langs = [...form.querySelectorAll('[name=lang]:checked')].map(input => input.value);
    const text = form.elements.text.value.trim();
    if (!langs.length && !text) { status.textContent = t('feedback.empty'); return; }
    if (!navigator.onLine) { status.textContent = t('net.offline'); return; }
    const button = form.querySelector('.primary');
    button.disabled = true;
    status.textContent = t('feedback.sending');
    try {
      const response = await fetch('./api/feedback', { method: 'POST', credentials: 'omit', headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ id: await feedbackId(), ui: lang(), langs, text }) });
      if (!response.ok) throw Error(response.status === 429 ? 'rate' : 'failed');
      await setMeta('feedback', { langs, at: Date.now() });
      root.querySelector('#feedbackForm').innerHTML = `<p>${t('feedback.thanks')}</p>
        <div class="row end"><button type="button" class="btn primary" data-feedback-close>${t('common.close')}</button></div>`;
      root.querySelector('[data-feedback-close]').onclick = close;
    } catch (error) {
      status.textContent = t(error.message === 'rate' ? 'feedback.rate' : 'feedback.failed');
      button.disabled = false;
    }
  };
}

export async function openFeedback(openDlg, close) {
  openDlg(feedbackHtml(await getMeta('feedback', null)));
  await bindFeedback(document.querySelector('#dlgBody'), close);
}
