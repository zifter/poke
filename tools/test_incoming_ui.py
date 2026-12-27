"""Cards on the way in the real app (headless Chrome, no network to the backend).

Entering a card that is on the way asks where the copy is from: a separate card leaves the "in transit" row untouched, a card
from the parcel closes it. Checked in Scan > List, the photo scanner (only the recognizer is stubbed) and the card dialog.
The same species on the way as another card is shown in each of them. "Received" and "All received" close exactly their order.

  python3 tools/test_incoming_ui.py [--shot out.png]  — without Chrome the test is skipped.
"""
from pathlib import Path
import json, re, shutil, sys, tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_upgrade import CHROME, ROOT, Server, launch_chrome, stop_chrome  # noqa: E402

RU = (ROOT / 'web/i18n/ru.js').read_text()


def ru(key):
    return re.search(rf"'{re.escape(key)}': '([^']*)'", RU).group(1)


dex = [json.loads(m) for m in re.findall(r'^\[\d+, "[^"]*", \d+\]', (ROOT / 'src/DexData.js').read_text(), re.M)]

# The scanner's recognizer: the photo "shows" the cards listed in window.SCAN.
RECOG = """export const warmup = () => {};
export const localScan = async () => ({ w: 100, h: 100, release() {}, visualOf: async () => null,
  found: window.SCAN.map(id => ({ box2d: [0, 0, 900, 900], visual: { top: [{ id, d: 0 }], dist: () => 256 } })) });
"""

SEED = r'''<!doctype html><meta charset="utf-8"><body><script type="module">
const rep = m => fetch('/result', { method: 'POST', body: m });
try {
  const { idb, setMeta } = await import('./core.js');
  const c = (set, n, name, d) => ({ id: set + '-' + n, set_id: set, number: String(n), name, dex: String(d), image: '', rarity: 'Common', cm_trend: 0.2 });
  const m = (n, name, d) => c('sv3pt5', n, name, d);
  await idb.putMany('catalog', [m(84, 'Doduo', 84), m(6, 'Charizard ex', 6), m(25, 'Pikachu', 25), m(1, 'Bulbasaur', 1), m(16, 'Pidgey', 16),
    m(19, 'Rattata', 19), c('base1', 58, 'Pikachu', 25)]);
  await setMeta('sets', [['sv3pt5', '151', 'Scarlet & Violet', 'MEW', 165, 207, '2023/09/22'], ['base1', 'Base', 'Base', 'BS', 102, 102, '1999/01/09']]);
  await setMeta('dex', DEX);
  await setMeta('syncUrl', 'http://127.0.0.1:9/unreachable');
  await setMeta('token', 'x');
  const row = (n, name, variant, qty, received, added, order = 'Zero 910', extra = {}) => ({ uid: 'inc:' + order + ':sv3pt5-' + n + ':' + variant,
    card_id: 'sv3pt5-' + n, name, set_id: 'sv3pt5', set_name: '151', number: String(n), variant, qty, received, order_id: order, shop: 'CardTrader',
    eta: '2026-12-28', price_eur: 0.2, added_at: added, updated_at: added, dirty: 0, ...extra });
  await idb.putMany('incoming', [row(84, 'Doduo', 'normal', 1, 0, 1), row(6, 'Charizard ex', 'holo', 2, 1, 1), row(25, 'Pikachu', 'normal', 1, 0, 1),
    row(16, 'Pidgey', 'normal', 2, 0, 1), row(19, 'Rattata', 'normal', 1, 0, 1), row(1, 'Bulbasaur', 'normal', 1, 0, 1, 'Zero 910', { deleted: true }),
    row(25, 'Pikachu', 'normal', 1, 0, 2, 'Second parcel')]);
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
  const until = (f, ms = 12000) => new Promise((ok, fail) => { const t0 = Date.now(); const k = async () => { let v; try { v = await f(); } catch {} if (v) ok(v); else if (Date.now() - t0 > ms) fail(Error('timeout: ' + f)); else setTimeout(k, 100); }; k(); });
  const db = store => new Promise(ok => { const r = indexedDB.open('pokedex'); r.onsuccess = () => { const t = r.result.transaction(store); t.objectStore(store).getAll().onsuccess = e => { ok(e.target.result); r.result.close(); }; }; });
  const tab = name => document.querySelector(`nav [data-tab="${name}"]`).click();
  const input = (sel, v) => { const el = $(sel); el.value = v; el.dispatchEvent(new Event('input')); };
  const rows = async () => Object.fromEntries((await db('incoming')).filter(r => !r.deleted).map(r => [r.order_id + ':' + r.number, r.received]));
  const cards = async () => (await db('cards')).map(c => `${c.card_id}:${c.variant}:${c.qty}`).sort();
  const raw = async () => JSON.stringify((await db('incoming')).sort((a, b) => a.uid.localeCompare(b.uid)));
  const rv = name => [...document.querySelectorAll('.rv')].find(el => el.querySelector('.rv-name')?.innerText === name);
  const choice = () => $('[name=entryFrom]:checked')?.value || '';
  // Waits until the review is saved: the list disappears after "Add checked".
  const addReview = async () => { $('#rvAdd').click(); await until(() => !$('#rvAdd')); };
  const list = async text => {
    tab('scan'); await until(() => $('[data-mode="bulk"]')); $('[data-mode="bulk"]').click(); await until(() => $('#bulkText'));
    input('#bulkText', text); $('#bulkGo').click(); await until(() => $('#rvAdd'));
  };
  const scan = async ids => {
    window.SCAN = ids;
    tab('scan'); await until(() => $('[data-mode="photo"]')); $('[data-mode="photo"]').click(); await until(() => $('#cam'));
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 40; canvas.getContext('2d').fillRect(0, 0, 40, 40);
    const files = new DataTransfer(); files.items.add(new File([await new Promise(ok => canvas.toBlob(ok))], 'card.png', { type: 'image/png' }));
    $('#cam').files = files.files; $('#cam').dispatchEvent(new Event('change')); await until(() => $('#rvAdd'));
  };
  const lookup = async (query, name) => {
    tab('scan'); await until(() => $('[data-mode="lookup"]')); $('[data-mode="lookup"]').click(); await until(() => $('#sq'));
    input('#sq', query); await until(() => $('#sres .tile'));
    [...document.querySelectorAll('#sres .tile')].find(el => el.innerText.includes(name)).click(); await until(() => $('#dlg').open && $('#bAdd'));
  };
  addEventListener('load', async () => {
    const out = {};
    try {
      const core = await import('./core.js');
      await until(() => core.S.catalog.length && core.S.incoming.length);
      // The app opens the home page as its last starting step; a tab chosen before that would be lost.
      await until(() => $('#addedTile, .welcome'));
      const start = await raw();
      // 1. List: a card on the way, a card that is not, and the same species in another set.
      await list('MEW 84\nMEW 1\nBS 58');
      out.same = rv('Doduo').querySelector('.coming-same').innerText; out.noSpecies = !rv('Doduo').querySelector('.coming-species');
      out.plain = !rv('Bulbasaur').querySelector('.coming-list');
      out.species = rv('Pikachu').querySelector('.coming-species').innerText; out.speciesSame = !rv('Pikachu').querySelector('.coming-same');
      out.firstChoice = choice();
      if (SHOT) { $('#entryFrom').scrollIntoView({ block: 'end' }); await sleep(3000); }
      // "Separate card" is the default.
      await addReview();
      out.lot = { cards: await cards(), untouched: await raw() === start };
      // 2. "From the parcel" closes the row; the scanner below starts with the remembered answer.
      await list('MEW 84');
      $('[name=entryFrom][value=parcel]').click(); await addReview();
      out.parcel = { cards: await cards(), rows: await rows() };
      // No question for cards that are not on the way (Doduo has already arrived).
      await list('MEW 1\nMEW 84'); out.noQuestion = !$('#entryFrom'); $('#rvClear').click();
      // 3. The scanner: the same question and hint, both answers.
      await scan(['sv3pt5-16', 'base1-58']);
      out.scanChoice = choice(); out.scanSame = !!rv('Pidgey').querySelector('.coming-same'); out.scanSpecies = !!rv('Pikachu').querySelector('.coming-species');
      $('[name=entryFrom][value=lot]').click(); await addReview();
      out.scanLot = { cards: await cards(), rows: await rows() };
      await scan(['sv3pt5-16']);
      $('[name=entryFrom][value=parcel]').click(); await addReview();
      out.scanParcel = { cards: await cards(), rows: await rows() };
      // 4. One card: two buttons instead of one; the separate card leaves the row open.
      await lookup('Charizard', 'Charizard ex');
      out.dlgSame = $('.coming-same').innerText; out.dlgButtons = [$('#bAdd').innerText, $('#bParcel').innerText];
      $('#bAdd').click(); await until(async () => (await cards()).includes('sv3pt5-6:normal:1')); await until(() => !$('#bAdd').disabled);
      out.dlgLot = await rows();
      closeDlg(); await lookup('Charizard', 'Charizard ex');
      // From the parcel without choosing a variant: the ordered variant (holo).
      $('#bParcel').click(); await until(async () => (await rows())['Zero 910:6'] === 2); await until(() => !$('#bParcel') && !$('#bAdd').disabled);
      out.dlgParcel = await cards(); out.dlgAfter = $('#bAdd').innerText;
      closeDlg();
      // The same species as another card: a hint, no question.
      await lookup('Pikachu', 'BS');
      out.dlgSpecies = $('.coming-species').innerText; out.dlgSpeciesAdd = $('#bAdd').innerText; out.dlgSpeciesAsk = !!$('#bParcel');
      closeDlg();
      // 5. The orders screen: "Received" closes the chosen order only, "All received" takes two taps.
      tab('wish'); await until(() => $('[data-wview="incoming"]')); out.tab = $('[data-wview="incoming"]').innerText;
      $('[data-wview="incoming"]').click(); await until(() => document.querySelectorAll('.inc-order').length === 2);
      out.summary = $('.wish-summary').innerText;
      const order = id => [...document.querySelectorAll('.inc-order')].find(el => el.innerText.includes(id));
      out.order = order('Zero 910').querySelector('.inc-head').innerText;
      order('Second parcel').querySelector('.inc-li').click(); await until(() => $('#dlg').open && $('#bAdd'));
      out.receive = $('#bAdd').innerText; out.receiveAsk = !!$('#bParcel');
      $('#bAdd').click(); await until(async () => (await rows())['Second parcel:25'] === 1); await until(() => $('#bParcel'));
      out.received = await rows();
      closeDlg();
      const before = await raw();
      order('Zero 910').querySelector('[data-iall]').click(); await sleep(200);
      out.confirm = order('Zero 910').querySelector('[data-iall]').innerText; out.oneTap = await raw() === before;
      // Leaving the screen forgets the first tap.
      tab('home'); tab('wish'); await until(() => order('Zero 910')); out.reset = order('Zero 910').querySelector('[data-iall]').innerText;
      order('Zero 910').querySelector('[data-iall]').click(); order('Zero 910').querySelector('[data-iall]').click();
      await until(async () => (await rows())['Zero 910:19'] === 1);
      out.all = { cards: await cards(), rows: await rows() };
      // Received orders stay visible: nothing to expand.
      await until(() => !$('[data-iall]')); out.done = [...document.querySelectorAll('.inc-order')].map(el => el.querySelectorAll('.inc-li').length).sort();
      out.brand = $('#view').innerText + out.same + out.species + out.dlgSpecies;
      out.deleted = (await db('incoming')).find(r => r.deleted).received;
      out.dirty = (await db('incoming')).filter(r => !r.deleted).every(r => r.dirty === 1);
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
    with tempfile.TemporaryDirectory(prefix='pokedex-incoming-') as tmp:
        tmp = Path(tmp)
        new = tmp / 'new'
        shutil.copytree(ROOT / 'web', new)
        html = (new / 'index.html').read_text()
        (new / 'index.html').write_text(html.replace('<script type="module" src="app.js"></script>',
                                                     PROBE.replace('SHOT', 'true' if shot else 'false') + '<script type="module" src="app.js"></script>'))
        (new / 'sw.js').write_text('')
        (new / 'recog.js').write_text(RECOG)
        (new / 'seed.html').write_text(SEED.replace('DEX', json.dumps(dex)))
        srv = Server(tmp)
        if shot:
            proc = launch_chrome([CHROME, '--headless=new', '--no-first-run', f'--user-data-dir={tmp / "prof-shot"}', '--window-size=390,1100',
                                     f'--screenshot={shot}', '--virtual-time-budget=20000',
                                     f'http://127.0.0.1:{srv.port}/new/seed.html'])
            stop_chrome(proc, wait=90)
        raw = srv.run('/new/seed.html', tmp / 'profile', timeout=90)
        srv.httpd.shutdown()
    assert raw and raw.startswith('RESULT '), f'no response: {raw}'
    r = json.loads(raw[len('RESULT '):])
    assert not r.get('fail'), r
    assert not r['errors'], r['errors']

    # Hints in a list row.
    assert ru('card.coming').format(n=1) in r['same'] and 'Zero 910' in r['same'], r['same']
    assert ru('card.comingSpecies').format(n=2) in r['species'] and 'MEW 25' in r['species'] and 'Second parcel' in r['species'], r['species']
    assert r['noSpecies'] and r['plain'] and r['speciesSame'], r
    # The question: "separate" is preselected, the answer is remembered.
    assert r['firstChoice'] == 'lot', r['firstChoice']
    lot = ['base1-58:normal:1', 'sv3pt5-1:normal:1', 'sv3pt5-84:normal:1']
    assert r['lot'] == {'cards': lot, 'untouched': True}, r['lot']
    start = {'Zero 910:84': 0, 'Zero 910:6': 1, 'Zero 910:25': 0, 'Zero 910:16': 0, 'Zero 910:19': 0, 'Second parcel:25': 0}
    assert r['noQuestion'], r
    assert r['parcel'] == {'cards': lot[:2] + ['sv3pt5-84:normal:2'], 'rows': {**start, 'Zero 910:84': 1}}, r['parcel']
    # The scanner.
    assert r['scanChoice'] == 'parcel' and r['scanSame'] and r['scanSpecies'], r
    assert r['scanLot']['rows'] == {**start, 'Zero 910:84': 1} and 'sv3pt5-16:normal:1' in r['scanLot']['cards'], r['scanLot']
    assert r['scanParcel']['rows'] == {**start, 'Zero 910:84': 1, 'Zero 910:16': 1} and 'sv3pt5-16:normal:2' in r['scanParcel']['cards'], r['scanParcel']
    # The card dialog.
    assert ru('card.coming').format(n=1) in r['dlgSame'] and r['dlgButtons'] == [ru('card.fromLot'), ru('card.fromParcel')], r
    assert r['dlgLot'] == r['scanParcel']['rows'], r['dlgLot']
    assert 'sv3pt5-6:holo:1' in r['dlgParcel'] and 'sv3pt5-6:normal:1' in r['dlgParcel'], r['dlgParcel']
    assert r['dlgAfter'] == r['dlgSpeciesAdd'] == ru('card.haveIt') and not r['dlgSpeciesAsk'], r
    assert ru('card.comingSpecies').format(n=2) in r['dlgSpecies'] and 'MEW 25' in r['dlgSpecies'], r['dlgSpecies']
    # The orders screen.
    assert r['tab'] == ru('inc.tab') + ' · 4' and '4 карты в пути' in r['summary'], (r['tab'], r['summary'])  # cyrillic-ok: Russian UI
    assert ru('inc.left').format(left=3, qty=7) in r['order'], r['order']
    assert r['receive'] == ru('card.receive') and not r['receiveAsk'], r
    assert r['received'] == {**r['scanParcel']['rows'], 'Zero 910:6': 2, 'Second parcel:25': 1}, r['received']
    assert r['confirm'] == ru('inc.confirmTap').format(n=3) and r['oneTap'] and r['reset'] == ru('inc.receiveAll'), r
    assert r['all']['rows'] == {'Zero 910:84': 1, 'Zero 910:6': 2, 'Zero 910:25': 1, 'Zero 910:16': 2, 'Zero 910:19': 1, 'Second parcel:25': 1}, r['all']
    assert {'sv3pt5-25:normal:2', 'sv3pt5-16:normal:3', 'sv3pt5-19:normal:1'} <= set(r['all']['cards']), r['all']
    assert r['done'] == [1, 5] and not re.search('pok[eé]mon', r['brand'], re.I) and r['deleted'] == 0 and r['dirty'], r
    print('PASS: cards on the way — separate or from the parcel in the list, scanner and card dialog; the same species hint; "Received" and "All received"')


if __name__ == '__main__':
    main()
