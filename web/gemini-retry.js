// The photo lives only in the memory of this operation. No queue, storage or background retry.
import { t } from './i18n.js';
export const PHOTO_FALLBACKS = ['gemini-3.8-flash', 'gemini-3.1-flash-lite'];
export async function generateWithFallback({ key, model, parts, schema, onStatus = () => {},
  request = fetch, wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
  online = () => navigator.onLine, timeoutMs = 20000 }) {
  const models = [...new Set([model, ...PHOTO_FALLBACKS])];
  for (let m = 0; m < models.length; m++) {
    const current = models[m];
    let compatibility = false;
    for (let attempt = 0; attempt < (m === 0 ? 2 : 1); attempt++) {
      if (!online()) throw Error(t('gemini.offline'));
      onStatus(m ? t('gemini.fallback', { model: current }) : attempt ? t('gemini.retry') : t('gemini.working'));
      let status, data;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const generationConfig = { responseMimeType: 'application/json' };
        if (!compatibility) Object.assign(generationConfig, { mediaResolution: 'MEDIA_RESOLUTION_HIGH', responseJsonSchema: schema });
        const resp = await request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(current)}:generateContent`, {
          method: 'POST', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ contents: [{ parts }], generationConfig }),
        });
        status = resp.status; data = await resp.json().catch(() => ({}));
        if (resp.ok) {
          const text = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
          if (!text) throw Error(t('gemini.empty'));
          let parsed;
          try { parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()); }
          catch { throw Error(t('gemini.unreadable')); }
          const cards = Array.isArray(parsed) ? parsed : parsed.cards;
          if (!Array.isArray(cards)) throw Error(t('gemini.badFormat'));
          onStatus(t('gemini.done', { model: current }));
          return cards;
        }
      } catch (err) {
        if (err.name !== 'AbortError' && !(err instanceof TypeError)) throw err;
        if (!online()) throw Error(t('gemini.offline'));
        status = 503; data = {};
      } finally { clearTimeout(timer); }
      const message = data?.error?.message || '';
      if (status === 402 || /prepay|billing|credits.*depleted/i.test(message))
        throw Error(t('gemini.billing'));
      if (status === 401 || status === 403) throw Error(t('gemini.denied'));
      if (status === 400 && !compatibility && /schema|mediaResolution|responseJsonSchema|unknown name/i.test(message)) {
        compatibility = true; attempt--; continue;
      }
      if (![429, 500, 502, 503, 504, 404].includes(status)) throw Error(message || t('gemini.status', { status }));
      if (status === 404 || status === 429) break; // another model may have a separate quota
      if (m === 0 && attempt === 0) await wait(2000);
    }
  }
  throw Error(t('gemini.exhausted'));
}
