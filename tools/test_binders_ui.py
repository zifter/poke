"""The "Binders" screen in the real app (headless Chrome).

Seeds the catalog, species and collection, then checks:
- creating your Pokédex binders (two generations, a generation starts a new page);
- opening a binder: 3D (WebGL) or a flat spread without WebGL, flipping and jumping to a number;
- the card dialog: the "binder, page, pocket" caption and changing the binder through the picker;
- saving binders to IndexedDB with the "unsent" mark; no JS errors.

  python3 tools/test_binders_ui.py [--shot out.png]  — without Chrome the test is skipped.
"""
from pathlib import Path
import json, re, shutil, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

dex = [json.loads(m) for m in re.findall(r'^\[\d+, "[^"]*", \d+\]', (ROOT / 'src/DexData.js').read_text(), re.M)]

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const { idb, setMeta } = await import('./core.js');
  await idb.putMany('catalog', [
    { id: 'sv3pt5-25', set_id: 'sv3pt5', number: '25', name: 'Pikachu', dex: '25', image: '', rarity: 'Common' },
    { id: 'sv3pt5-1', set_id: 'sv3pt5', number: '1', name: 'Bulbasaur', dex: '1', image: '', rarity: 'Common' },
    { id: 'neo1-1', set_id: 'neo1', number: '1', name: 'Chikorita', dex: '152', image: '', rarity: 'Common' }]);
  await setMeta('sets', [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22'], ['neo1', 'Neo Genesis', 'Neo', '', 111, 111, '2000/12/16']]);
  await setMeta('dex', DEX);
  await setMeta('syncUrl', 'http://127.0.0.1:9/unreachable');
  await setMeta('token', 'x');
  const row = (uid, card_id, name, dex, in_binder) => ({ uid, card_id, name, set_id: card_id.split('-')[0], number: card_id.split('-')[1], dex, qty: 1,
    variant: 'normal', condition: 'NM', in_binder, image: '', updated_at: 1, synced_at: 1, dirty: 0, added_at: 1 });
  await idb.putMany('cards', [row('u-pika', 'sv3pt5-25', 'Pikachu', '25', true), row('u-chiko', 'neo1-1', 'Chikorita', '152', true)]);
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
  const until = (f, ms = 12000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = () => { let v; try { v = f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 100); }; k(); });
  const db = store => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const t = r.result.transaction(store); t.objectStore(store).getAll().onsuccess = e => { ok(e.target.result); r.result.close(); }; }; });
  addEventListener('load', async () => {
    const out = {};
    try {
      await until(() => $('#homeSearch'));
      const dexTab = $('nav [data-tab=dex]');
      if (dexTab.innerText.trim() !== dexTab.querySelector('[data-i18n]').innerText) throw Error('extra dex caption');
      dexTab.click();
      if (!/2\D+1025/.test($('.dex-summary summary').innerText)) throw Error('living dex count');
      $('nav [data-tab=home]').click();
      const prices = $('details.collection-count');
      if (prices.open) throw Error('price details should start closed');
      prices.querySelector('summary').click();
      if (!prices.open) throw Error('price details inaccessible');
      $('#bindersTile').click();
      if (!$('#binderPresets')) throw Error('binders hidden');
      $('#binderPresets').click();
      await until(() => document.querySelectorAll('[data-open-binder]').length === 5);
      out.tiles = [...document.querySelectorAll('[data-open-binder] b')].map(b => b.innerText);
      out.tile0 = document.querySelector('[data-open-binder]').innerText;
      document.querySelector('[data-open-binder]').click();
      await until(() => $('#binderView')?.open && ($('#bvStage canvas') || $('#bvStage .flat-spread')));
      out.mode = $('#bvStage canvas') ? '3d' : 'flat';
      out.page0 = $('#bvPage').innerText;
      $('#bvNext').click(); await new Promise(r => setTimeout(r, 700));
      out.page1 = $('#bvPage').innerText;
      $('#bvDex').value = '152'; $('#bvJump').requestSubmit(); await new Promise(r => setTimeout(r, 700));
      out.page152 = $('#bvPage').innerText;
      if (SHOT) { $('#bvDex').value = '25'; $('#bvJump').requestSubmit(); await new Promise(r => setTimeout(r, 1500)); rep('SHOT'); await new Promise(r => setTimeout(r, 4000)); }
      $('#bvClose').click();
      // The card dialog: slot and binder change.
      $('nav [data-tab=home]').click();
      if (!$('#bindersTile b').textContent.includes('5') || !$('#bindersTile .muted').textContent.startsWith('2 '))
        throw Error('binder count or progress');
      await until(() => document.querySelector('.li'));
      const li = [...document.querySelectorAll('.li')].find(el => /Pikachu/.test(el.innerText));
      li.click();
      await until(() => $('#dlg').open && document.querySelector('[data-binder-row]'));
      out.where = document.querySelector('.owned-list').innerText;
      const sel = document.querySelector('[data-binder-row]');
      out.options = [...sel.options].map(o => o.textContent.trim());
      sel.value = ''; sel.dispatchEvent(new Event('change'));
      await until(async () => (await db('cards')).find(c => c.uid === 'u-pika' && !c.in_binder));
      out.binders = (await db('binders')).map(b => ({ name: b.name, from: b.dex_from, to: b.dex_to, gen: b.gen_new_page, dirty: b.dirty }));
      const pika = (await db('cards')).find(c => c.uid === 'u-pika');
      out.pika = { in_binder: pika.in_binder, dirty: pika.dirty };
    } catch (e) { out.fail = String(e.stack || e); }
    out.errors = errors;
    rep('RESULT ' + JSON.stringify(out));
  });
})();
</script>'''


def main():
    if not Path(CHROME).exists():
        print('SKIP: no Chrome (the CHROME variable)')
        return
    shot = sys.argv[sys.argv.index('--shot') + 1] if '--shot' in sys.argv else None
    with tempfile.TemporaryDirectory(prefix='pokedex-binders-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(ROOT / 'web', new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>',
                                                     PROBE.replace('SHOT', 'true' if shot else 'false') + '<script type="module" src="app.js"></script>'))
        (new / 'sw.js').write_text('')
        (new / 'seed.html').write_text(SEED.replace('DEX', json.dumps(dex)))
        srv = Server(tmp)
        if shot:
            # A separate run with a screenshot of the open 3D binder (for a visual check).
            proc = launch_chrome([CHROME, '--headless=new', '--no-first-run', f'--user-data-dir={tmp / "prof-shot"}', '--window-size=430,900',
                                     '--enable-unsafe-swiftshader', f'--screenshot={shot}', '--virtual-time-budget=30000',
                                     f'http://127.0.0.1:{srv.port}/new/seed.html'])
            stop_chrome(proc, wait=90)
        raw = srv.run('/new/seed.html', tmp / 'profile', timeout=60)
        srv.httpd.shutdown()
    assert raw and raw.startswith('RESULT '), f'no response: {raw}'
    r = json.loads(raw[len('RESULT '):])
    assert not r.get('fail'), r
    assert not r['errors'], r['errors']
    assert r['tiles'] == ['Gen 1–2', 'Gen 3–4', 'Gen 5–6', 'Gen 7–9', 'Энергии и тренеры'], r['tiles']  # cyrillic-ok: Russian UI
    assert '2 из 251' in r['tile0'] and 'поколение с новой страницы' in r['tile0'], r['tile0']  # cyrillic-ok: Russian UI
    assert r['page0'] == 'стр. 1 из 29' and r['page1'] == 'стр. 2–3 из 29', (r['page0'], r['page1'])  # cyrillic-ok: Russian UI
    assert r['page152'] == 'стр. 18–19 из 29', r['page152']  # Gen 2 starts on p. 18; cyrillic-ok: Russian UI
    assert 'Gen 1–2, стр. 3, карман 7' in r['where'], r['where']  # cyrillic-ok: Russian UI
    assert r['options'][:2] == ['Не в биндере', 'Gen 1–2 (по номеру)'], r['options']  # cyrillic-ok: Russian UI
    assert r['pika'] == {'in_binder': False, 'dirty': 1}, r['pika']
    assert len(r['binders']) == 5 and all(b['dirty'] == 1 for b in r['binders']), r['binders']
    black = next(b for b in r['binders'] if b['name'] == 'Gen 7–9')
    assert (black['from'], black['to'], black['gen']) == (722, 1025, True), black
    white = next(b for b in r['binders'] if b['name'] == 'Энергии и тренеры')  # cyrillic-ok: Russian UI
    assert (white['from'], white['to'], white['gen']) == (0, 0, False), white
    g12 = next(b for b in r['binders'] if b['name'] == 'Gen 1–2')
    assert g12['from'] == 1 and g12['to'] == 251, g12
    print(f'PASS: binders — Pokédex presets, viewer ({r["mode"]}), flipping, jump to #152, card slot, binder change')


if __name__ == '__main__':
    main()
