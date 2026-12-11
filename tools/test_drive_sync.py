"""Migrating the old PWA, offline edits and Google Drive confirmation in Chrome."""

import shutil
import tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server

PROBE = r"""
<script type="module">
import {S, idb, getMeta, setMeta, loadAll, addCards} from './core.js';
import {attachDrive, sync} from './net.js';

const originalFetch = window.fetch;
const stores = ['cards', 'wishlist', 'binders', 'incoming', 'activity'];
const remote = Object.fromEntries(stores.map(store => [store, new Map()]));
const local = {uid:'old-local', card_id:'test-1', name:'Pikachu', qty:2, variant:'normal', condition:'NM', updated_at:100, dirty:1};
const server = {uid:'old-cloud', card_id:'test-2', name:'Raichu', qty:1, updated_at:150};
const event = {id:'old-event', group_id:'group', occurred_at:99, received_at:100, device_id:'sheet',
  category:'collection', action:'add', details:{count:1}};
let privateCalls = 0, driveCalls = 0, loseAnswer = true, account = '111', lastLegacyPull;
let delayDrive, waitDrive, lastChanges;
const check = (result, message) => { if (!result) throw Error(message); };
const until = async predicate => {
  for (let i = 0; i < 250; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw Error('timed out');
};
window.fetch = async (url, opts = {}) => {
  if (url === './api/catalog') return Response.json({ok: true,
    catalogCols: ['card_id','name','set_id','number','dex','updated_at'],
    catalog: [['test-1','Pikachu','test','1','25',100]],
    sets: [], dex: [[25,'Pikachu',1]], packs: [],
  });
  if (url === '/legacy-test') {
    privateCalls++;
    const body = JSON.parse(opts.body);
    check(body.token === 'old-token', 'wrong legacy credential');
    const reply = {ok: true, serverTime: Date.now()};
    if (body.action === 'push') Object.assign(reply, {accepted: body.rows.length, wishlist: {accepted: 0}});
    if (body.action === 'pull') {
      lastLegacyPull = body;
      Object.assign(reply, {cards: [server], catalog: [], wishlist: [], binders: [], incoming: []});
    }
    if (body.action === 'activityPush') reply.ids = body.events.map(row => row.id);
    if (body.action === 'activityPull') Object.assign(reply, {events: [event], cursor: 120, more: false});
    return Response.json(reply);
  }
  if (url === './api/drive/session') return Response.json({enabled: true, account, email: 'tester@example.test'});
  if (url === './api/drive/sync') {
    driveCalls++;
    if (opts.headers['x-pokedex-account'] !== account) return Response.json({error:'wrong-account'}, {status:409});
    const changes = JSON.parse(opts.body);
    lastChanges = changes;
    for (const store of stores) {
      for (const row of changes[store] || []) {
        const key = store === 'activity' ? row.id : row.uid, before = remote[store].get(key);
        if (!before || row.updated_at > before.updated_at) remote[store].set(key, row);
      }
    }
    if (loseAnswer) { loseAnswer = false; throw Error('network'); }
    const snapshot = Object.fromEntries(stores.map(store => [store, [...remote[store].values()]]));
    if (delayDrive) await new Promise(resolve => { waitDrive = resolve; });
    return Response.json({rows:snapshot, spreadsheetId:'sheet-test'});
  }
  return originalFetch(url, opts);
};
try {
  await until(() => S.catalog.length && !document.querySelector('#syncBtn').classList.contains('spin'));
  await setMeta('token','old-token');
  await setMeta('syncUrl','/legacy-test');
  await setMeta('since',50);
  await setMeta('activityCursor',50);
  await idb.put('cards',local);
  await attachDrive('111');
  check(lastLegacyPull.since === 0 && S.cards.some(row => row.uid === server.uid), 'legacy collection not pulled in full');
  check((await idb.get('activity',event.id)).id === event.id, 'legacy journal missing');
  await sync().then(() => { throw Error('expected lost response'); }, () => {});
  check((await getMeta('driveProfile')).importing && await getMeta('token') === 'old-token', 'retired source before ACK');
  await sync();
  check(remote.cards.size === 2 && remote.activity.has(event.id), 'first import incomplete or duplicated');
  check(!(await getMeta('driveProfile')).importing && !await getMeta('token') && (await getMeta('ownerApi')).token === 'old-token', 'legacy sync still selected');
  const previous = privateCalls;
  Object.defineProperty(navigator,'onLine',{configurable:true,get:() => false});
  await addCards([{card:S.catalog[0],variant:'normal'}]);
  check((await idb.get('cards',local.uid)).dirty, 'offline change not queued');
  delete navigator.onLine;
  account = '222';
  await attachDrive('222').then(() => { throw Error('bound different account'); }, () => {});
  await sync().then(() => { throw Error('sent to different account'); }, () => {});
  check((await idb.get('cards',local.uid)).dirty, 'wrong account cleared queue');
  account = '111';
  delayDrive = true;
  const pending = sync();
  await until(() => waitDrive);
  await addCards([{card:S.catalog[0],variant:'normal'}]);
  delayDrive = false;
  waitDrive();
  await pending;
  check((await idb.get('cards',local.uid)).dirty, 'response cleared a newer edit');
  await sync();
  await loadAll();
  check(remote.cards.get(local.uid).qty === 4 && S.cards.find(row => row.uid === local.uid).dirty === 0, 'quantity not synced');
  check(privateCalls === previous && driveCalls >= 5, 'used legacy sync after transfer');
  // Without edits the automatic sync runs at most once every 5 minutes; the button — always; the log — only the tail.
  const calls = driveCalls;
  await sync();
  check(driveCalls === calls, 'idle automatic sync hit Sheets again');
  await sync(false, true);
  check(driveCalls === calls + 1, 'manual sync skipped');
  check(lastChanges.activitySince >= 100, 'activity tail not requested: ' + JSON.stringify(lastChanges));
  await setMeta('driveSyncAt', Date.now() - 6 * 60 * 1000);
  await sync();
  check(driveCalls === calls + 2, 'automatic sync after 5 minutes skipped');
  await originalFetch('/result', {method:'POST', body:'RESULT OK'});
} catch (error) { await originalFetch('/result', {method:'POST', body:'RESULT ' + error.stack}); }
</script>
"""

if not Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    web = root / 'web'
    shutil.copytree(ROOT / 'web', web)
    (web / 'sw.js').write_text('')
    page = web / 'index.html'
    page.write_text(page.read_text().replace('</body>', PROBE + '</body>'))
    server = Server(root)
    try:
        result = server.run('/web/index.html', root / 'profile', timeout=35)
    finally:
        server.httpd.shutdown()
    assert result == 'RESULT OK', result
print('PASS: sync without edits at most once every 5 min, the log as a tail; migrating from the old spreadsheet, a lost ACK, offline, a foreign account, a concurrent edit')
