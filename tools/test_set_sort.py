"""Сортировка сета учитывает валюту, отсутствующие цены и фильтр наличия."""
from pathlib import Path
import subprocess
root=Path(__file__).resolve().parents[1]
s=(root/'web/app.js').read_text()
price=s[s.index('function priceOf('):s.index('function collectionValue')]
draw=s[s.index('function drawSet('):s.index('// ---------- Оценка покупки')]
t=r'''
import assert from 'node:assert/strict';
import { isBoosterCandidate } from './web/purchases.js';
import { t, fmtMoney } from './web/i18n.js';
const USD_EUR=.92;
const cards=[{id:'cheap',number:'1',cm_trend:1},{id:'unknown',number:'2'},{id:'usd',number:'3',tcg_market:30.06},{id:'eur',number:'4',cm_trend:20}];
const S={setMap:new Map([['test',{name:'Test',printed:4,total:4}]]),owned:new Map([['eur',1]]),coming:new Map()};
const UI={openSet:{id:'test',mode:'all',sort:'price'}};
let visible;const nodes={};const $=s=>nodes[s] ||= {};const setCards_=()=>cards;const tile=c=>c.id;const esc=s=>s;const money=n=>n;const pct=()=>0;
const document={querySelectorAll:()=>[]};const bindTiles=(root,list)=>visible=list;const rSets=()=>{};const copy=()=>{};
'''
checks=r'''
drawSet();assert.deepEqual(visible.map(c=>c.id),['usd','eur','cheap','unknown']);assert.equal(priceOf(cards[2]).eur,30.06*.92);
UI.openSet.mode='miss';drawSet();assert.deepEqual(visible.map(c=>c.id),['usd','cheap','unknown']);
$('#setSort').onchange({target:{value:'number'}});assert.deepEqual(visible.map(c=>c.id),['cheap','unknown','usd']);
UI.openSet.mode='own';drawSet();assert.deepEqual(visible.map(c=>c.id),['eur']);assert.deepEqual(cards.map(c=>c.id),['cheap','unknown','usd','eur']);
console.log('PASS: descending EUR/converted USD; unpriced last; filters; number reset; click mapping uses sorted list');
'''
subprocess.run(['node','--input-type=module'],cwd=root,input=t+price+draw+checks,text=True,check=True)
