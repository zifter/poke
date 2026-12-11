// Feedback: free text. An answer is tied to a random device id not linked to the collection or account
// (meta.feedbackId): sending again replaces the previous answer instead of adding a new one — so the server counts people,
// not taps. The "What language are your cards in?" question was removed by the owner's decision 2026-12-11 (OpenSpec
// change feedback-text-only); the server still accepts old answers with languages from clients with an old SW.
import { t, lang } from './i18n.js';
import { getMeta, setMeta, esc } from './core.js';

export function feedbackHtml() {
  return `<h3>${t('feedback.title')}</h3>
    <form id="feedbackForm">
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

// Attach handlers to an already shown form. close — closes the dialog.
export async function bindFeedback(root, close) {
  const form = root.querySelector('#feedbackForm');
  const status = root.querySelector('#feedbackStatus');
  root.querySelector('[data-feedback-close]').onclick = close;
  form.onsubmit = async event => {
    event.preventDefault();
    const text = form.elements.text.value.trim();
    if (!text) { status.textContent = t('feedback.empty'); return; }
    if (!navigator.onLine) { status.textContent = t('net.offline'); return; }
    const button = form.querySelector('.primary');
    button.disabled = true;
    status.textContent = t('feedback.sending');
    try {
      const response = await fetch('./api/feedback', { method: 'POST', credentials: 'omit', headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ id: await feedbackId(), ui: lang(), text }) });
      if (!response.ok) throw Error(response.status === 429 ? 'rate' : 'failed');
      await setMeta('feedback', { at: Date.now() });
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
  openDlg(feedbackHtml());
  await bindFeedback(document.querySelector('#dlgBody'), close);
}
