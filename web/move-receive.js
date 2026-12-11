// The receiver of the move from the old address: the move/ page in a hidden iframe of cards.zifter.dev.
// Accepts data only from the old address and only as an iframe; writes to this address's database and answers
// which rows are now in it. Details — web/move.js.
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
