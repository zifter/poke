// Приёмник переноса с прежнего адреса: страница move/ в скрытом iframe cards.zifter.dev.
// Принимает данные только от прежнего адреса и только как iframe; пишет в базу этого адреса и отвечает,
// какие строки теперь в ней есть. Подробности — web/move.js.
import { idb } from './core.js';
import { applyPayload, oldOrigin } from './move.js';

const from = oldOrigin(location.origin);
if (window.parent !== window && from !== location.origin) {
  addEventListener('message', async e => {
    if (e.origin !== from || e.source !== window.parent || e.data?.type !== 'move-data') return;
    try {
      const { have } = await applyPayload(idb, e.data.payload, localStorage);
      window.parent.postMessage({ type: 'move-done', have }, from);
    } catch (error) {
      window.parent.postMessage({ type: 'move-failed', message: String(error?.message || error) }, from);
    }
  });
  window.parent.postMessage({ type: 'move-ready' }, from);
}
