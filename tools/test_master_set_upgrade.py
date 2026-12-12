"""Master set: upgrading from the previous version without losses (headless Chrome + Node).

The previous version is the commit before web/finishes.js appeared (without it — HEAD). Its code writes a catalog without
finishes and a collection with old variants (normal, reverse, promo), some rows unsent. Then:
1. the new PWA: rows and dirty are in place, the set screen has no master set (no finishes in the catalog yet);
2. the catalog got finishes (as after a sync): "master" progress counts the old rows (holo as normal,
   promo for a card without data), the "Master set" mode, a Poké Ball is added as a separate row next to the old ones;
3. the previous PWA version opens the same database again: the new row is visible (by its variant key), no errors.
Backend: the Apps Script Cards sheet and the Drive sheet (Worker mergeTable) accept the new variant without new columns,
pull returns it together with the old rows.
"""
from pathlib import Path
import json, re, shutil, subprocess, sys, tempfile, time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, git, launch_chrome, stop_chrome  # noqa: E402


def previous_ref():
    added = git('log', '--diff-filter=A', '--format=%H', '--', 'web/finishes.js').split()
    return added[-1] + '^' if added else 'HEAD'


FINISHES = {
    'sv8pt5-1': 'normal|reverse|reverse.masterball:1.44:1.98:0.7:1.06|reverse.pokeball:0.43:0.3:0.02:0.3',
    'sv8pt5-2': 'holo|holo.cosmos:3',
}

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const { idb, setMeta } = await import('./core.js');
  await idb.putMany('catalog', [
    { id: 'sv8pt5-1', set_id: 'sv8pt5', set_name: 'Prismatic Evolutions', number: '1', name: 'Exeggcute', dex: '102', rarity: 'Common', image: '', cm_trend: 0.05, updated_at: 10 },
    { id: 'sv8pt5-2', set_id: 'sv8pt5', set_name: 'Prismatic Evolutions', number: '2', name: 'Exeggutor', dex: '103', rarity: 'Rare', image: '', cm_trend: 0.2, updated_at: 10 },
    { id: 'sv8pt5-3', set_id: 'sv8pt5', set_name: 'Prismatic Evolutions', number: '3', name: 'Durant', dex: '632', rarity: 'Common', image: '', updated_at: 10 }]);
  await setMeta('sets', [['sv8pt5', 'Prismatic Evolutions', 'Scarlet & Violet', 'PRE', 3, 3, '2025/01/17']]);
  await setMeta('dex', [[102, 'Exeggcute', 1], [103, 'Exeggutor', 1], [632, 'Durant', 5]]);
  await setMeta('syncUrl', 'http://127.0.0.1:9/unreachable');
  await setMeta('token', 'upgrade-test');
  const row = (uid, card, name, number, variant, dirty) => ({ uid, card_id: card, name, set_id: 'sv8pt5', set_name: 'Prismatic Evolutions',
    number, dex: '', qty: 1, variant, condition: 'NM', in_binder: false, image: '', updated_at: dirty ? Date.now() : 1000, synced_at: dirty ? 0 : 1000, dirty: dirty ? 1 : 0, added_at: 1 });
  await idb.putMany('cards', [row('u-a', 'sv8pt5-1', 'Exeggcute', '1', 'normal', 0), row('u-b', 'sv8pt5-1', 'Exeggcute', '1', 'reverse', 1),
    row('u-c', 'sv8pt5-2', 'Exeggutor', '2', 'normal', 1), row('u-d', 'sv8pt5-3', 'Durant', '3', 'promo', 0)]);
  location.href = '/new/index.html';
} catch (e) { rep('SEEDERR ' + (e.stack || e)); }
</script>'''

COMMON = r'''
  const rep = m => fetch('/result', { method: 'POST', body: m });
  const errors = [];
  addEventListener('error', e => errors.push('ERR ' + e.message + ' @' + e.filename + ':' + e.lineno));
  addEventListener('unhandledrejection', e => errors.push('REJ ' + (e.reason && (e.reason.stack || e.reason))));
  const $ = s => document.querySelector(s);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = (f, ms = 12000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = () => { let v; try { v = f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 100); }; k(); });
  const store = (name, mode = 'readonly', fn = s => s.getAll()) => new Promise((ok, fail) => { const r = indexedDB.open('pokedex');
    r.onsuccess = () => { const tx = r.result.transaction(name, mode); const q = fn(tx.objectStore(name)); tx.oncomplete = () => { r.result.close(); ok(q.result); }; tx.onerror = () => fail(tx.error); }; });
'''

PROBE_NEW = r'''<script>
(() => {
''' + COMMON + r'''
  const FINISHES = %s;
  addEventListener('load', async () => {
    const out = {};
    try {
      await until(() => /Моя коллекция/.test($('#view').innerText));  // cyrillic-ok: Russian UI
      const phase = sessionStorage.getItem('phase') || '1';
      out.phase = phase;
      out.cards = await store('cards');
      document.querySelector('[data-tab="sets"]').click();
      await until(() => document.querySelector('.setrow[data-set="sv8pt5"]'));
      document.querySelector('.setrow[data-set="sv8pt5"]').click();
      await until(() => $('#sgrid .tile'));
      out.set = $('#view').innerText;
      out.viewChips = document.querySelectorAll('[data-sv]').length;
      if (phase === '1') {
        // The catalog got finishes — as after a snapshot sync.
        const catalog = await store('catalog');
        await store('catalog', 'readwrite', s => { catalog.forEach(c => { if (FINISHES[c.id]) s.put({ ...c, finishes: FINISHES[c.id], updated_at: 20 }); }); return s.count(); });
        sessionStorage.setItem('phase', '2');
        rep('STEP ' + JSON.stringify({ ...out, errors }));
        location.reload();
        return;
      }
      document.querySelector('[data-sv="master"]').click();
      await until(() => document.querySelectorAll('#sgrid [data-slot]').length);
      out.slots = [...document.querySelectorAll('#sgrid [data-slot]')].map(el => el.getAttribute('aria-label'));
      document.querySelector('[data-sm="miss"]').click();
      await until(() => document.querySelectorAll('#sgrid [data-slot]').length && document.querySelector('[data-sm="miss"]').classList.contains('on'));
      out.missing = [...document.querySelectorAll('#sgrid [data-slot]')].map(el => el.getAttribute('aria-label'));
      document.querySelector('[data-sm="all"]').click();
      await until(() => document.querySelector('[data-sm="all"]').classList.contains('on'));
      document.querySelector('[data-sv="cards"]').click();
      await until(() => $('#sgrid .tile[data-i]'));
      [...document.querySelectorAll('#sgrid .tile')].find(el => /Exeggcute/.test(el.innerText)).click();
      await until(() => $('#dlg').open && $('#bAdd'));
      if ($('#cardReference').open) throw Error('reference should start collapsed');
      $('#cardReference summary').click();
      out.dialog = $('#dlgBody').innerText;
      $('#specialVariants summary').click();
      $('[name=cardVariant][value="reverse.pokeball"]').click();
      if (!$('#specialVariants summary').textContent.includes('Poké Ball')) throw Error('hidden selected finish');
      $('#bAdd').click();
      await until(async () => (await store('cards')).some(r => r.variant === 'reverse.pokeball'));
      await sleep(300);
      out.after = await store('cards');
      $('#dlgBody .btn[onclick]').click();
      await until(() => !$('#dlg').open);
      await until(() => /Мастер-сет: 5 из 7/.test($('#view').innerText));  // cyrillic-ok: Russian UI
      out.setAfter = $('#view').innerText;
      sessionStorage.setItem('phase', '3');
      rep('STEP ' + JSON.stringify({ ...out, errors }));
      location.href = '/old/web/index.html';
    } catch (e) { out.fail = String(e.stack || e); rep('RESULT ' + JSON.stringify({ ...out, errors })); }
  });
})();
</script>''' % json.dumps(FINISHES)

PROBE_OLD = r'''<script>
(() => {
''' + COMMON + r'''
  addEventListener('load', async () => {
    const out = { phase: 'old' };
    try {
      await until(() => /Моя коллекция/.test($('#view').innerText) && /Exeggcute/.test($('#view').innerText));  // cyrillic-ok: Russian UI
      await sleep(500);
      out.home = $('#view').innerText;
      out.cards = await store('cards');
    } catch (e) { out.fail = String(e.stack || e); }
    rep('RESULT ' + JSON.stringify({ ...out, errors }));
  });
})();
</script>'''

BACKEND = r"""
const assert = require('node:assert/strict');
const header = COLS.Cards;
const old = (uid, variant) => { const r = header.map(() => ''); Object.assign(r, { [CARD.uid]: uid, [CARD.card_id]: 'sv8pt5-1', [CARD.qty]: 1,
  [CARD.variant]: variant, [CARD.updated_at]: 5, [CARD.synced_at]: 5, [CARD.number]: '1' }); return r; };
const values = [header.slice(), old('u-a', 'normal'), old('u-b', 'reverse'), old('u-d', 'promo')];
const sheetOf = rows => ({ getLastRow: () => rows.length, getLastColumn: () => rows[0]?.length || 0, getMaxColumns: () => 40,
  getRange: (r, c, n, w) => ({ getValues: () => rows.slice(r - 1, r - 1 + n).map(x => x.slice(c - 1, c - 1 + w)),
    getDisplayValues: () => rows.slice(r - 1, r - 1 + n).map(x => x.slice(c - 1, c - 1 + w)),
    setValues: v => v.forEach((line, y) => { rows[r - 1 + y] = rows[r - 1 + y] || []; line.forEach((cell, x) => { rows[r - 1 + y][c - 1 + x] = cell; }); }) }) });
const empty = name => sheetOf([COLS[name] ? COLS[name].slice() : []]);
const sheets = { Cards: sheetOf(values), Catalog: empty('Catalog'), Sets: empty('Sets'), Dex: sheetOf([['dex'], [1, 'Bulbasaur', 1]]),
  Wishlist: empty('Wishlist'), Binders: empty('Binders'), Incoming: empty('Incoming'), Packs: empty('Packs') };
global.SpreadsheetApp = { getActive: () => ({ getSheetByName: n => sheets[n] }), flush() {} };
global.LockService = { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) };
global.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) };
ensureHeader_ = () => {}; status_ = () => ({});
const added = { uid: 'u-new', card_id: 'sv8pt5-1', name: 'Exeggcute', set_id: 'sv8pt5', number: '1', qty: 1, variant: 'reverse.pokeball',
  condition: 'NM', in_binder: false, updated_at: 10 };
assert.deepEqual(push_({ rows: [added] }), { accepted: 1, conflicts: 0 });
assert.equal(values[0].length, header.length, 'no new columns in Cards');
const pulled = pull_({ since: 0, catalogSince: 0 }).cards;
assert.deepEqual(pulled.map(r => [r.uid, r.variant]), [['u-a', 'normal'], ['u-b', 'reverse'], ['u-d', 'promo'], ['u-new', 'reverse.pokeball']]);
console.log('PASS: Apps Script — Cards takes the new variant without new columns, pull returns it with the old rows');
"""

DRIVE = r"""
import assert from 'node:assert/strict';
import { mergeTable } from './worker/google-collection.js';
const columns = %s, previous = %s;
assert.deepEqual(columns, previous, 'Drive Cards sheet columns unchanged');
const sheetRow = (uid, variant) => columns.map(c => ({ uid, card_id: 'sv8pt5-1', qty: '1', variant, updated_at: '5' })[c] ?? '');
const sheet = { values: [columns, sheetRow('u-a', 'normal'), sheetRow('u-d', 'promo')] };
const { rows, updates } = mergeTable({ store: 'cards', columns, key: 'uid' }, sheet,
  [{ uid: 'u-new', card_id: 'sv8pt5-1', qty: 1, variant: 'reverse.masterball', updated_at: 10 }], 99);
assert.deepEqual(rows.map(r => [r.uid, r.variant]), [['u-a', 'normal'], ['u-d', 'promo'], ['u-new', 'reverse.masterball']]);
assert.equal(updates.length, 1);
assert.equal(updates[0].index, null, 'appended, old rows untouched');
console.log('PASS: Drive sheet (Worker) — new variant appended without new columns, old rows untouched');
"""


def drive_columns(src):
    return re.search(r"cards: \['Cards', '([^']+)'\]", src).group(1).split(' ')


def chrome(ref):
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    with tempfile.TemporaryDirectory(prefix='pokedex-master-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(ROOT / 'web', new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>', PROBE_NEW + '<script type="module" src="app.js"></script>'))
        (new / 'sw.js').write_text('')
        out = tmp / 'old'
        out.mkdir()
        archive = subprocess.run(['git', '-C', str(ROOT), 'archive', ref, 'web'], check=True, capture_output=True).stdout
        subprocess.run(['tar', '-x', '-C', str(out)], input=archive, check=True)
        old_html = (out / 'web' / 'index.html').read_text()
        (out / 'web' / 'index.html').write_text(old_html.replace('<script type="module" src="app.js"></script>', PROBE_OLD + '<script type="module" src="app.js"></script>'))
        (out / 'web' / 'sw.js').write_text('')
        (out / 'web' / 'seed.html').write_text(SEED)
        srv = Server(tmp)
        proc = launch_chrome([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                              f'--user-data-dir={tmp / "profile"}', f'http://127.0.0.1:{srv.port}/old/web/seed.html'])
        try:
            end = time.time() + 90
            while time.time() < end and not any(r.startswith(('RESULT ', 'SEEDERR')) for r in srv.results):
                time.sleep(0.3)
        finally:
            stop_chrome(proc)
            srv.httpd.shutdown()
    results = list(srv.results)
    assert not any(r.startswith('SEEDERR') for r in results), results
    steps = [json.loads(r[5:]) for r in results if r.startswith('STEP ')]
    final = next((json.loads(r[7:]) for r in results if r.startswith('RESULT ')), None)
    assert final, results
    assert not final.get('fail'), final
    p1 = next(s for s in steps if s['phase'] == '1')
    p2 = next(s for s in steps if s['phase'] == '2')
    for s in (p1, p2, final):
        assert not s['errors'], s['errors']
    cards = {c['uid']: c for c in p1['cards']}
    assert set(cards) == {'u-a', 'u-b', 'u-c', 'u-d'}, cards
    assert cards['u-b']['dirty'] and cards['u-c']['dirty'] and not cards['u-a']['dirty'], 'unsent edits keep dirty'
    assert 'Мастер-сет' not in p1['set'] and p1['viewChips'] == 0, 'no master set without finishes in the catalog'  # cyrillic-ok: Russian UI
    assert 'Мастер-сет: 4 из 7' in p2['set'] and 'отделки известны у 2 из 3 карт' in p2['set'], p2['set'][:500]  # cyrillic-ok: Russian UI
    assert len(p2['slots']) == 7, p2['slots']
    assert len(p2['missing']) == 3 and all('Не хватает' in s for s in p2['missing']), p2['missing']  # cyrillic-ok: Russian UI
    assert any('Poké Ball' in s and 'Не хватает' in s for s in p2['slots']), p2['slots']  # cyrillic-ok: Russian UI
    assert any(s.startswith('Exeggutor') and 'Холо,' in s and 'Есть' in s for s in p2['slots']), 'holo rare stored as normal counts'  # cyrillic-ok: Russian UI
    assert 'Особые отделки' in p2['dialog'] and 'Master Ball' in p2['dialog'], p2['dialog'][:600]  # cyrillic-ok: Russian UI
    after = {c['uid']: c for c in p2['after']}
    new_rows = [c for c in p2['after'] if c['variant'] == 'reverse.pokeball']
    assert len(new_rows) == 1 and new_rows[0]['dirty'] and new_rows[0]['qty'] == 1, new_rows
    for uid in ('u-a', 'u-b', 'u-c', 'u-d'):
        assert after[uid]['variant'] == cards[uid]['variant'] and after[uid]['qty'] == 1, (uid, after[uid])
    assert after['u-b']['dirty'] and after['u-c']['dirty']
    assert 'Мастер-сет: 5 из 7' in p2['setAfter']  # cyrillic-ok: Russian UI
    assert 'reverse.pokeball' in final['home'], final['home'][:600]
    assert len(final['cards']) == 5, final['cards']
    print(f'PASS: Chrome — upgrade from {ref}: rows and dirty kept, no master set until finishes arrive, master progress counts '
          'old variants, Poké Ball added as its own row, previous PWA opens the same data without errors')


def main():
    ref = previous_ref()
    code = (ROOT / 'src/DexData.js').read_text() + (ROOT / 'src/Code.js').read_text() + '\n' + BACKEND
    subprocess.run(['node'], input=code, text=True, check=True)
    current = drive_columns((ROOT / 'worker/google-collection.js').read_text())
    previous = drive_columns(git('show', f'{ref}:worker/google-collection.js'))
    subprocess.run(['node', '--input-type=module'], input=DRIVE % (json.dumps(current), json.dumps(previous)), text=True, check=True, cwd=ROOT)
    prev_cols = re.search(r"Cards: \[([^\]]+)\]", git('show', f'{ref}:src/Code.js')).group(1)
    cur_cols = re.search(r"Cards: \[([^\]]+)\]", (ROOT / 'src/Code.js').read_text()).group(1)
    assert prev_cols == cur_cols, 'Apps Script Cards columns unchanged'
    chrome(ref)


if __name__ == '__main__':
    main()
