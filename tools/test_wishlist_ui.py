"""Wishlist by variant and quantity in headless Chrome (offline: no network requests are made).

- An old wish (no variant, no qty) reads as "any variant, 1" and is removed by any added copy, as before.
- In the card dialog the wish editor sets the variant (any / normal / holo / reverse / the card's special finishes) and the count.
- The wishlist tab shows "Wanted: 2 × …"; a copy of another variant leaves it untouched; each matching copy lowers it; the last one
  removes the wish. Everything is stored in IndexedDB as dirty rows for sync.

  python3 tools/test_wishlist_ui.py  — skipped without Chrome.
"""
from pathlib import Path
import json, shutil, sys, tempfile, time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

WEB = ROOT / 'web'

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const { idb, setMeta } = await import('./core.js');
  const base = { set_id: 'sv3pt5', set_name: '151', series: 'Scarlet & Violet', rarity: 'Common', image: '' };
  await idb.putMany('catalog', [
    { ...base, id: 'sv3pt5-25', number: '25', name: 'Pikachu', dex: '25', cm_trend: 1.5, cm_rev_trend: 2,
      finishes: 'normal|reverse|reverse.pokeball:4:4:3:5' },
    { ...base, id: 'sv3pt5-6', number: '6', name: 'Charizard ex', dex: '6', cm_trend: 20 }]);
  await setMeta('sets', [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22']]);
  await setMeta('lang', 'en');
  // Old rows: written by a previous version, without variant and qty.
  const wish = (id, name, number) => ({ uid: 'wish:' + id, card_id: id, name, set_id: 'sv3pt5', set_name: '151', number,
    image: '', priority: '', max_price: number === '6' ? 25 : '', note: '', added_at: 1, updated_at: 1, deleted: false, dirty: 0 });
  await idb.putMany('wishlist', [wish('sv3pt5-25', 'Pikachu', '25'), wish('sv3pt5-6', 'Charizard ex', '6')]);
  location.href = 'index.html';
} catch (e) { rep('SEEDERR ' + (e.stack || e)); }
</script>'''

PROBE = r'''<script>
(() => {
  const rep = m => fetch('/result', { method: 'POST', body: m });
  const errors = [];
  addEventListener('error', e => errors.push('ERR ' + e.message + ' @' + e.filename + ':' + e.lineno));
  addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason && (e.reason.stack || e.reason))));
  const $ = s => document.querySelector(s);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = (f, ms = 12000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = () => { let v; try { v = f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 100); }; k(); });
  const rows = () => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const q = r.result.transaction('wishlist').objectStore('wishlist').getAll(); q.onsuccess = () => { ok(q.result); r.result.close(); }; }; });
  const wishTab = async () => { document.querySelector('nav [data-tab="wish"]').click(); await until(() => /to buy/.test($('#view').innerText)); await sleep(150); return $('#view').innerText; };
  const openWish = async name => { [...document.querySelectorAll('.wish-li')].find(el => el.innerText.includes(name)).click(); await until(() => $('#dlg').open && $('#bAdd')); await sleep(100); };
  const pick = async variant => { document.querySelector(`[name=cardVariant][value="${variant}"]`).click(); };
  const add = async () => { const before = $('#toast').textContent; $('#bAdd').click(); await until(() => $('#toast').textContent !== before && !$('#bAdd').disabled); await sleep(150); return $('#toast').textContent; };
  const close = async () => { closeDlg(); await until(() => !$('#dlg').open); };
  addEventListener('load', async () => {
    const out = {};
    try {
      await until(() => /My collection/.test($('#view').innerText));
      out.wish0 = await wishTab();
      // Old "any, 1" wish: still removed by any copy.
      await openWish('Charizard');
      out.oldEditor = $('#wishVariant')?.value;
      await pick('holo'); out.toastOld = await add(); await close();
      out.wish1 = await wishTab();
      // Specific wish: two reverse Poké Ball copies.
      await openWish('Pikachu');
      out.options = [...$('#wishVariant').options].map(o => o.value);
      $('#wishVariant').value = 'reverse.pokeball'; $('#wishVariant').dispatchEvent(new Event('change'));
      await until(() => $('#dlg').open && $('#wishQty') && !$('#wishQty').disabled && $('#wishVariant').value === 'reverse.pokeball');
      $('#wishQty').value = '2'; $('#wishQty').dispatchEvent(new Event('change'));
      await until(() => $('#wishQty') && !$('#wishQty').disabled && $('#wishQty').value === '2'); await sleep(200);
      await close();
      out.wish2 = await wishTab();
      await openWish('Pikachu');
      await pick('reverse'); out.toastOther = await add();
      await pick('reverse.pokeball'); out.toastOne = await add();
      out.qtyAfterOne = $('#wishQty')?.value;
      await close();
      out.wish3 = await wishTab();
      out.rows3 = (await rows()).map(r => ({ uid: r.uid, variant: r.variant, qty: r.qty, deleted: r.deleted, dirty: r.dirty }));
      await openWish('Pikachu');
      await pick('reverse.pokeball'); out.toastLast = await add();
      out.editorGone = !$('#wishVariant');
      await close();
      out.wish4 = await wishTab();
      out.rows4 = (await rows()).map(r => ({ uid: r.uid, variant: r.variant, qty: r.qty, deleted: r.deleted, dirty: r.dirty }));
    } catch (e) { out.fail = String(e.stack || e); }
    rep('RESULT ' + JSON.stringify({ ...out, errors }));
  });
})();
</script>'''


def main():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    with tempfile.TemporaryDirectory(prefix='pokedex-wishui-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(WEB, new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>', PROBE + '<script type="module" src="app.js"></script>'))
        (new / 'sw.js').write_text('')
        (new / 'seed.html').write_text(SEED)
        srv = Server(tmp)
        proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--accept-lang=en-US,en',
                              f'--user-data-dir={tmp / "profile"}', f'http://127.0.0.1:{srv.port}/new/seed.html'])
        try:
            end = time.time() + 90
            while time.time() < end and not any(r.startswith(('RESULT ', 'SEEDERR')) for r in srv.results):
                time.sleep(0.3)
        finally:
            stop_chrome(proc)
            srv.httpd.shutdown()
    results = list(srv.results)
    assert not any(r.startswith('SEEDERR') for r in results), results
    r = next((json.loads(x[len('RESULT '):]) for x in results if x.startswith('RESULT ')), None)
    assert r, results
    assert not r.get('fail'), r
    assert not r['errors'], r['errors']
    assert '2 cards to buy' in r['wish0'] and 'Wanted:' not in r['wish0'], r['wish0'][:400]
    assert ', up to €25.00' in r['wish0'], 'the max price limit stays'
    assert r['oldEditor'] == '', 'an old wish reads as any variant'
    assert 'removed from wishlist' in r['toastOld'], r['toastOld']
    assert 'Charizard' not in r['wish1'], r['wish1'][:400]
    assert r['options'] == ['', 'normal', 'holo', 'reverse', 'reverse.pokeball'], r['options']
    assert 'Wanted: 2 × reverse holo · Poké Ball' in r['wish2'] and '2 cards to buy' in r['wish2'], r['wish2'][:400]
    assert '€8.00' in r['wish2'], 'the total counts the wished variant price × copies'
    assert 'wishlist' not in r['toastOther'], ('another variant does not touch the wish', r['toastOther'])
    assert 'still wanted: 1' in r['toastOne'], r['toastOne']
    assert r['qtyAfterOne'] == '1', r['qtyAfterOne']
    assert 'Wanted: 1 × reverse holo · Poké Ball' in r['wish3'] and 'owned: 1' in r['wish3'], r['wish3'][:400]
    pika3 = next(x for x in r['rows3'] if x['uid'] == 'wish:sv3pt5-25')
    assert pika3 == {'uid': 'wish:sv3pt5-25', 'variant': 'reverse.pokeball', 'qty': 1, 'deleted': False, 'dirty': 1}, pika3
    assert 'removed from wishlist' in r['toastLast'] and r['editorGone'], r['toastLast']
    assert 'Pikachu' not in r['wish4'], r['wish4'][:400]
    assert all(x['deleted'] and x['dirty'] == 1 for x in r['rows4']), r['rows4']
    print('PASS: Chrome — old wishes are any/1 and removed by any copy; the editor sets variant and count; other variants do not count; '
          'matching copies lower the count and the last removes the wish; max price kept; dirty rows for sync')


if __name__ == '__main__':
    main()
