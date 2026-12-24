"""A network response during a local edit, automatic sending of "in transit" rows and the atomicity of adding and receiving cards."""
import shutil
import tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server

PROBE = r"""
<script type="module">
import { S, idb, setMeta, setIncoming, addCards, setWish } from './core.js';
import { sync } from './net.js';

const check = (ok, message) => { if (!ok) throw Error(message); };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) {
  for (let i = 0; i < 240; i++) {
    if (await fn()) return;
    await delay(50);
  }
  throw Error('Timed out: ' + fn + ' / ' + document.querySelector('#view').innerText.slice(0, 160));
}
const realFetch = window.fetch;
const card = { id: 'demo-1', name: 'Example', set_id: 'demo', number: '1', dex: '1' };
// An unsent "in transit" row as an older version left it: the app no longer edits these rows, but still sends them.
const legacyEdit = async qty => {
  const row = { uid: 'inc:new:demo-1:normal', card_id: 'demo-1', name: 'Example', set_id: 'demo', number: '1', variant: 'normal',
    qty, received: 0, order_id: 'new', shop: '', updated_at: Math.max(Date.now(), (S.incoming[0]?.updated_at || 0) + 1), dirty: 1 };
  await idb.putMany('incoming', [row]);
  setIncoming([row]);
  window.dispatchEvent(new Event('collection-changed'));
};
let pushes = 0, remote, releasePush, oldServer = false, conflict = false, dropPull = false, lastPull;
window.fetch = async (url, options) => {
  if (String(url) !== '/fake-sync') return realFetch(url, options);
  const req = JSON.parse(options.body);
  const reply = { ok: true, serverTime: Date.now() };
  if (req.action === 'push') {
    pushes++;
    if (pushes === 1) await new Promise(resolve => { releasePush = resolve; });
    reply.accepted = req.rows.length;
    if (!oldServer) {
      const sent = req.incoming[0];
      remote = conflict ? { ...sent, shop: 'edited in sheet', updated_at: sent.updated_at + 100 } : sent;
      reply.incoming = { accepted: conflict ? 0 : 1, conflicts: conflict ? 1 : 0 };
    }
  }
  if (req.action === 'pull') {
    lastPull = req;
    if (dropPull) throw Error('connection lost after push');
    Object.assign(reply, { cards: [], catalog: [], incoming: remote && (!conflict || req.since === 0) ? [remote] : [] });
  }
  if (req.action === 'activityPush') reply.ids = req.events.map(e => e.id);
  if (req.action === 'activityPull') Object.assign(reply, { cursor: 0, events: [] });
  return Response.json(reply);
};
try {
  await until(() => document.querySelector('#firstSync'));
  await setMeta('syncUrl', '/fake-sync');
  await setMeta('token', 'test');
  await legacyEdit(1);
  await until(() => releasePush);
  await legacyEdit(2);
  await delay(4250); // The second edit's timer has expired; the first request has not answered yet.
  releasePush();
  await until(() => pushes === 2 && S.incoming[0]?.dirty === 0);
  check(remote.qty === 2 && S.incoming[0].qty === 2, 'old response replaced newer order');

  oldServer = true;
  await legacyEdit(3);
  await until(() => pushes === 3 && !document.querySelector('#syncBtn').classList.contains('spin'));
  await delay(4250);
  check(pushes === 3 && (await idb.all('incoming'))[0].dirty, 'old backend cleared or repeatedly retried an unsupported order');

  oldServer = false; conflict = true; dropPull = true;
  await setMeta('catalogSince', 123);
  await sync().then(() => { throw Error('expected failed pull'); }, e => check(e.message.includes('connection lost'), e.message));
  dropPull = false;
  await sync();
  check(lastPull.since === 0 && lastPull.catalogSince === 123 && S.incoming[0].shop === 'edited in sheet',
    'server conflict lost across an interrupted pull');

  await setMeta('token', '');
  await setWish(card, true);
  const before = (await idb.all('incoming'))[0];
  const receipt = [{card, qty: 3, incomingUid: before.uid}];
  const originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function(...args) {
    if (this.name === 'wishlist') throw new Error('simulated write failure');
    return originalPut.apply(this, args);
  };
  try {
    await addCards(receipt);
    throw Error('expected abort');
  } catch (error) {
    check(error.message === 'simulated write failure', error.message);
  } finally { IDBObjectStore.prototype.put = originalPut; }
  check(!(await idb.all('cards')).length && !(await idb.all('wishlist'))[0].deleted &&
    !(await idb.all('incoming'))[0].received, 'partial receipt after write failure');
  await addCards([{card, qty: 3}]);
  check((await idb.all('cards'))[0].qty === 3 && (await idb.all('wishlist'))[0].deleted, 'add after a failed write');
  check(JSON.stringify((await idb.all('incoming'))[0]) === JSON.stringify(before), 'adding a separate card changed an in-transit row');
  await Promise.all([addCards(receipt), addCards(receipt)]);
  check((await idb.all('cards'))[0].qty === 6 && (await idb.all('incoming'))[0].received === 3, 'duplicate receipt after concurrent confirmation');
  await realFetch('/result', {method:'POST', body:'RESULT OK'});
} catch (error) { await realFetch('/result', {method:'POST', body:'RESULT ' + error.stack}); }
</script>"""


def main():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome')
        return
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        web = root / 'web'
        shutil.copytree(ROOT / 'web', web)
        (web / 'sw.js').write_text('')
        page = web / 'index.html'
        page.write_text(page.read_text().replace('</body>', PROBE + '</body>'))
        server = Server(root)
        try:
            result = server.run('/web/index.html', root / 'profile', timeout=60)
        finally:
            server.httpd.shutdown()
        assert result == 'RESULT OK', result
    print('PASS: automatic sync of in-transit rows, an edit during push/pull, an old server, rollback and retry of receiving; a separate card leaves rows untouched')


if __name__ == '__main__':
    main()
