"""The first launch without a token and an offline collection in Chrome."""

import shutil
import tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server

PROBE = r"""
<script type="module">
import {S, idb, getMeta, loadAll, search, addCards} from './core.js';
import {sync} from './net.js';

const originalFetch = window.fetch;
const online = () => navigator.onLine;
let calls = 0, broken = false, privateCalls = 0;
const catalog = {
  ok: true, catalogCols: ['card_id','name','set_id','number','dex','cm_trend','updated_at'],
  catalog: [['demo-1','Bulbasaur','demo','1','1',2,100]],
  sets: [['demo','Demo','Series','DM',40,40,'2026/01/01']],
  dex: [[1,'Bulbasaur',1]], packs: [],
};
window.fetch = async (url, options) => {
  if (String(url) === './api/catalog') {
    if (options.credentials !== 'omit') throw Error('catalog credentials');
    calls++;
    return broken ? Response.json({ok: true, catalog: []}) : Response.json(catalog);
  }
  if (options?.method === 'POST' && String(url) !== '/result') {
    privateCalls++;
    throw Error('unexpected private write');
  }
  return originalFetch(url, options);
};
const check = (result, message) => { if (!result) throw Error(message); };
const until = async predicate => {
  for (let i = 0; i < 160; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('timed out');
};
try {
  await until(() => S.catalog.length === 1 && document.querySelector('#syncState').textContent.includes('на устройстве'));  // cyrillic-ok: Russian UI
  check(calls === 1, 'automatic download');
  check(search('DM 1')[0]?.cm_trend === 2, 'catalog lookup and price');
  check(!await getMeta('catalogSince', 0) && !await getMeta('since', 0), 'private cursors changed');
  Object.defineProperty(navigator, 'onLine', {configurable: true, get: () => false});
  window.dispatchEvent(new Event('offline'));
  await addCards([{card: S.catalog[0], variant: 'normal'}]);
  await loadAll();
  check(S.owned.get('demo-1') === 1 && (await idb.all('cards'))[0].dirty, 'offline data missing');

  delete navigator.onLine;
  check(online(), 'browser online after test override');
  broken = true;
  await sync(false, true).then(() => { throw Error('accepted incomplete snapshot'); }, () => {});
  check(S.catalog.length === 1 && S.owned.get('demo-1') === 1, 'bad update damaged cached data');
  window.dispatchEvent(new Event('online'));
  await until(() => !document.querySelector('#syncBtn').classList.contains('spin'));
  check(calls === 2 && privateCalls === 0, 'guest sent a private request or refreshed twice');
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
        result = server.run('/web/index.html', root / 'profile', timeout=30)
    finally:
        server.httpd.shutdown()
    assert result == 'RESULT OK', result
print('PASS: the first launch without a token, search and edits offline, a refresh failure, personal data stays local')
