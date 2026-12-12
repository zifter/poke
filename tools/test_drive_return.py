"""Back from the Google sign-in (?drive=ready) in Chrome: an empty device connects the account and loads the collection
by itself; a device with its own cards keeps the explicit "Connect collection" choice."""

import shutil
import tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server

MOCK = r"""
const originalFetch = window.fetch;
const stores = ['cards', 'wishlist', 'binders', 'incoming', 'activity'];
const cloud = {uid:'cloud-1', card_id:'test-1', name:'Pikachu', qty:3, variant:'normal', updated_at:150};
window.driveSyncs = 0;
window.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url === './api/catalog') return Response.json({ok: true,
    catalogCols: ['card_id','name','set_id','number','dex','updated_at'],
    catalog: [['test-1','Pikachu','test','1','25',100]],
    sets: [], dex: [[25,'Pikachu',1]], packs: [],
  });
  if (url === './api/drive/session') return Response.json({enabled: true, account: '111', email: 'tester@example.test'});
  if (url === './api/drive/sync') {
    window.driveSyncs++;
    if (opts.headers['x-pokedex-account'] !== '111') return Response.json({error: 'wrong-account'}, {status: 409});
    const rows = Object.fromEntries(stores.map(store => [store, store === 'cards' ? [cloud] : []]));
    return Response.json({rows, spreadsheetId: 'sheet-test'});
  }
  if (url.includes('/api/')) return Response.json({ok: true});
  return originalFetch(url, opts);
};
const check = (result, message) => { if (!result) throw Error(message); };
const until = async predicate => {
  for (let i = 0; i < 250; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw Error('timed out');
};
"""

# An empty device: the account is connected without opening Settings and the cloud collection arrives.
EMPTY = r"""
<script type="module">
import {S, getMeta} from './core.js';
import {t} from './i18n.js';
""" + MOCK + r"""
try {
  await until(async () => (await getMeta('driveProfile'))?.spreadsheetId === 'sheet-test' && S.cards.length);
  check(S.cards.some(row => row.uid === 'cloud-1' && row.qty === 3), 'cloud collection not loaded');
  check(!(await getMeta('driveProfile')).importing, 'import not completed');
  check(!new URL(location.href).searchParams.has('drive'), 'return marker left in the address');
  check(!document.querySelector('#dlg').open, 'settings opened on an empty device');
  await until(() => !document.querySelector('#syncState').textContent.includes(t('hdr.local')));
  await originalFetch('/result', {method:'POST', body:'RESULT OK'});
} catch (error) { await originalFetch('/result', {method:'POST', body:'RESULT ' + error.stack}); }
</script>
"""

# Seed a guest card on the device (first launch), then return from the sign-in on the same profile.
SEED = r"""
<script type="module">
import {S, idb} from './core.js';
""" + MOCK + r"""
try {
  await until(() => S.catalog.length && !document.querySelector('#syncBtn').classList.contains('spin'));
  await idb.put('cards', {uid:'guest-1', card_id:'test-1', name:'Pikachu', qty:1, variant:'normal', updated_at:100, dirty:1});
  await originalFetch('/result', {method:'POST', body:'RESULT OK'});
} catch (error) { await originalFetch('/result', {method:'POST', body:'RESULT ' + error.stack}); }
</script>
"""

KEEP = r"""
<script type="module">
import {getMeta} from './core.js';
""" + MOCK + r"""
try {
  await until(() => document.querySelector('#dlg').open && document.querySelector('#driveAttach'));
  check(!await getMeta('driveProfile') && window.driveSyncs === 0, 'device with its own cards connected without asking');
  check(!new URL(location.href).searchParams.has('drive'), 'return marker left in the address');
  await originalFetch('/result', {method:'POST', body:'RESULT OK'});
} catch (error) { await originalFetch('/result', {method:'POST', body:'RESULT ' + error.stack}); }
</script>
"""

if not Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    for name, probe in (('empty', EMPTY), ('seed', SEED), ('keep', KEEP)):
        web = root / name
        shutil.copytree(ROOT / 'web', web)
        (web / 'sw.js').write_text('')
        page = web / 'index.html'
        page.write_text(page.read_text().replace('</body>', probe + '</body>'))
    server = Server(root)
    try:
        result = server.run('/empty/index.html?drive=ready', root / 'profile-empty', timeout=40)
        assert result == 'RESULT OK', 'empty device: ' + result
        # The seed and the return share one profile; they are different paths of the same origin, so IndexedDB is shared.
        result = server.run('/seed/index.html', root / 'profile-keep', timeout=40)
        assert result == 'RESULT OK', 'seed: ' + result
        result = server.run('/keep/index.html?drive=ready', root / 'profile-keep', timeout=40)
        assert result == 'RESULT OK', 'device with cards: ' + result
    finally:
        server.httpd.shutdown()
print('PASS: back from the Google sign-in, an empty device connects and loads the collection; a device with cards asks')
