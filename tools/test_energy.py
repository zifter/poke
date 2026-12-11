"""Unnumbered basic energies and energy sets: search, the label, recognition by the © year (needs Node.js).

  python3 tools/test_energy.py
"""
from pathlib import Path
import json, subprocess, sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'tools'))
from jsbundle import js  # noqa: E402

fixture = {
    'sets': [['swsh1', 'Sword & Shield', 'Sword & Shield', 'SSH', 202, 216, '2020/02/07'],
             ['swsh9', 'Brilliant Stars', 'Sword & Shield', 'BRS', 172, 186, '2022/02/25'],
             ['sve', 'Scarlet & Violet Energies', 'Scarlet & Violet', 'SVE', 24, 24, '2023/03/31'],
             ['mee', 'Mega Evolution Energy', 'Mega Evolution', 'MEE', 16, 16, '2025/09/25']],
    'cards': [{'id': i, 'set_id': s, 'number': n, 'name': nm, 'dex': ''} for i, s, n, nm in [
        ('swsh1-energy-lightning', 'swsh1', '', 'Lightning Energy'),
        ('swsh9-energy-lightning', 'swsh9', '', 'Lightning Energy'),
        ('swsh9-energy-fire', 'swsh9', '', 'Fire Energy'),
        ('swsh9-170', 'swsh9', '170', 'Lightning Energy'),
        ('sve-17', 'sve', '17', 'Grass Energy'),
        ('mee-10', 'mee', '10', 'Basic Fire Energy')]]}

logic = r'''
const assert=require('node:assert/strict');
setSets(fixture.sets);setCatalog(fixture.cards);
const ids=l=>l.map(c=>c.id);
// Energy sets: code and number with and without zeros.
assert.deepEqual(ids(search('MEE 010')),['mee-10']);
assert.deepEqual(ids(search('MEE 10')),['mee-10']);
assert.deepEqual(ids(search('SVE 017')),['sve-17']);
// An unnumbered energy: a label with the year, search by the © year.
assert.equal(setLabel(S.byId.get('swsh9-energy-lightning')),'BRS · без номера, ©2022');  // cyrillic-ok: Russian UI
assert.deepEqual(ids(search('lightning 2022')),['swsh9-energy-lightning']);
assert.deepEqual(ids(search('energy 2022')),['swsh9-energy-lightning','swsh9-energy-fire']);
assert.deepEqual(ids(search('2020 energy')),['swsh1-energy-lightning']);
assert.equal(search('lightning energy').length,3);
// Recognition: name + © year → set; without a year — unnumbered cards first, with a mark.
let x=resolveItem({name:'Lightning Energy',number:'',copyright_year:'2022'});
assert.equal(x.card.id,'swsh9-energy-lightning');assert.equal(x.match,'year');assert.equal(x.needsCheck,false);
x=resolveItem({name:'Lightning Energy',number:'',copyright_year:'2020'});assert.equal(x.card.id,'swsh1-energy-lightning');
x=resolveItem({name:'Lightning Energy',number:''});
assert.ok(x.card.id.endsWith('-energy-lightning'));assert.equal(x.needsCheck,true);assert.ok(x.alts.some(c=>c.id==='swsh9-170'));
x=resolveItem({name:'Lightning Energy',number:'',copyright_year:'2019'});assert.equal(x.needsCheck,true);assert.match(x.warn,/2019/);
// The number was read — the regular path; the year does not interfere.
assert.equal(resolveItem({set_code:'BRS',number:'170',name:'Lightning Energy',copyright_year:'2022'}).card.id,'swsh9-170');
// The Gemini answer: the year reaches matching; a similar image of another year does not override the choice.
const visual={top:[{id:'swsh1-energy-lightning',d:10},{id:'swsh9-energy-lightning',d:12}],dist:id=>id==='swsh1-energy-lightning'?10:12};
x=geminiItem({set_code:'',number:'',name:'Lightning Energy',copyright_year:'2022',variant:'normal',confidence:.9},visual);
assert.equal(x.card.id,'swsh9-energy-lightning');assert.equal(x.checked,true);
// The card is not in the image index: no "the image does not look alike".
const far={top:[{id:'swsh9-170',d:20}],dist:id=>id==='swsh9-170'?20:256,has:id=>id==='swsh9-170'};
x=geminiItem({set_code:'MEE',number:'010',name:'Basic Fire Energy',variant:'holo',confidence:.9},far);
assert.equal(x.card.id,'mee-10');assert.equal(x.needsCheck,false);assert.equal(x.warn,'');
console.log('PASS: MEE/SVE by code and number; an unnumbered energy — the label, search by year, recognition by the © year, a photo does not override the year');
'''

out = subprocess.run(['node'], input=js('web/core.js') + '\nconst fixture=' + json.dumps(fixture) + ';\n' + logic,
                     text=True, capture_output=True)
if out.returncode:
    sys.exit(out.stderr)
print(out.stdout.strip())
