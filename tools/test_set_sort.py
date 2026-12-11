"""Set sorting accounts for the currency, missing prices and the ownership filter."""
from pathlib import Path
import subprocess
root=Path(__file__).resolve().parents[1]
s=(root/'web/app.js').read_text()
price=s[s.index('function priceOf('):s.index('function collectionValue')]
draw=s[s.index('function isMainCard('):s.index('// ---------- Purchase evaluation')]
t=r'''
import assert from 'node:assert/strict';
import { isBoosterCandidate } from './web/purchases.js';
import { masterProgress, ownedSlots, finishLabel } from './web/finishes.js';
import { t, fmtMoney } from './web/i18n.js';
const USD_EUR=.92;
const cards=[{id:'cheap',number:'1',cm_trend:1},{id:'unknown',number:'2'},{id:'usd',number:'3',tcg_market:30.06},{id:'eur',number:'4',cm_trend:20}];
const S={setMap:new Map([['test',{name:'Test',printed:4,total:4}]]),owned:new Map([['eur',1]]),coming:new Map(),cards:[]};
const UI={openSet:{id:'test',mode:'all',sort:'price'}};
let visible;const nodes={};const $=s=>nodes[s] ||= {};const setCards_=()=>cards;const tile=c=>c.id;const esc=s=>s;const money=n=>n;const pct=()=>0;
const document={querySelectorAll:()=>[]};const bindTiles=(root,list)=>visible=list;const rSets=()=>{};const copy=()=>{};
'''
checks=r'''
drawSet();assert.deepEqual(visible.map(c=>c.id),['usd','eur','cheap','unknown']);assert.equal(priceOf(cards[2]).eur,30.06*.92);
UI.openSet.mode='miss';drawSet();assert.deepEqual(visible.map(c=>c.id),['usd','cheap','unknown']);
$('#setSort').onchange({target:{value:'number'}});assert.deepEqual(visible.map(c=>c.id),['cheap','unknown','usd']);
UI.openSet.mode='own';drawSet();assert.deepEqual(visible.map(c=>c.id),['eur']);assert.deepEqual(cards.map(c=>c.id),['cheap','unknown','usd','eur']);
assert.ok($('#view').innerHTML.includes('известным ценам (2 из 3)'));  // cyrillic-ok: Russian UI
assert.ok(isMainCard({number:'TG09'}, {printed:30,total:30,name:'Trainer Gallery'}));
assert.ok(!isMainCard({number:'199'}, {printed:165,total:207,name:'151'}));
cards.forEach(c=>{delete c.cm_trend;delete c.tcg_market;});drawSet();
assert.ok($('#view').innerHTML.includes('Стоимость недостающих карт основного сета неизвестна'));  // cyrillic-ok: Russian UI
assert.ok(!$('#view').innerHTML.includes('0,00'));
cards.forEach(c=>S.owned.set(c.id,1));drawSet();assert.ok($('#view').innerHTML.includes('докупать нечего'));  // cyrillic-ok: Russian UI
console.log('PASS: descending EUR/converted USD; unpriced last; filters; number reset; click mapping uses sorted list');
'''
subprocess.run(['node','--input-type=module'],cwd=root,input=t+price+draw+checks,text=True,check=True)
