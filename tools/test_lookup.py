"""Promo card search and an editing regression. Does not replace a check on a device.
Optional: python3 tools/test_lookup.py /path/to/pull.json — the full catalog.
"""
from pathlib import Path
import json, subprocess, sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402
root = Path(__file__).resolve().parents[1]
core = js('web/core.js')
fixture = {
 'sets': [['mep','MEP Black Star Promos','Mega Evolution','MEP',112,112,'2025/09/26'],['svp','Scarlet & Violet Black Star Promos','','PR-SV',102,75,''],['swshp','SWSH Black Star Promos','','PR-SW',307,304,''],['smp','SM Black Star Promos','','PR-SM',248,250,''],['xyp','XY Black Star Promos','','PR-XY',211,216,''],['me4','Chaos Rising','','CRI',86,122,''],['me5','Pitch Black','','PBL',84,129,'']],
 'cards': [{'id':id,'set_id':sid,'number':n,'name':name,'dex':dex} for id,sid,n,name,dex in [
 ('mep-079','mep','079','Charmeleon','5'),('svp-1','svp','1','Sprigatito','906'),('swshp-SWSH015','swshp','SWSH015','Cinderace V','815'),('smp-SM01','smp','SM01','Rowlet','722'),('xyp-XY01','xyp','XY01','Chespin','650'),('me4-12','me4','12','Test card','25'),('me5-12','me5','12','Armarouge','936')]]}
if len(sys.argv)>1:
 p=json.loads(Path(sys.argv[1]).read_text());fixture={'sets':p['sets'],'cards':[dict(zip(p['catalogCols'],r),id=r[0]) for r in p['catalog']]}
tests = r'''
const assert=require('node:assert/strict');
setSets(fixture.sets);setCatalog(fixture.cards);
for(const [q,id] of [['MEP 079','mep-079'],['MEP EN 079','mep-079'],['MEP079','mep-079'],['MEP 79','mep-079'],['PR-SV 001','svp-1'],['SVP001','svp-1'],['SVP 001','svp-1'],['PR-SW 015','swshp-SWSH015'],['SWSH015','swshp-SWSH015'],['SWSH 15','swshp-SWSH015'],['SM01','smp-SM01'],['PR-SM 1','smp-SM01'],['XY01','xyp-XY01'],['CRI 12','me4-12'],['PBL 012/084','me5-12']]) {
 assert.ok(search(q).some(c=>c.id===id),q);
 assert.equal(resolveItem(parseLine(q)).card?.id,id,'batch '+q);
}
assert.equal(parseLine('PR-SV 001 reverse x2').qty,2);assert.equal(parseLine('PR-SV 001 reverse x2').variant,'reverse');
assert.equal(resolveItem({set_code:'PR-SW',number:'15',name:'Cinderace V'}).card.id,'swshp-SWSH015');
assert.equal(resolveItem({number:'SWSH015',name:'Cinderace V'}).card.id,'swshp-SWSH015');
assert.equal(resolveItem({set_code:'PROMO',number:'SVP001',name:'Sprigatito'}).card.id,'svp-1');
assert.ok(!setLabel(S.byId.get('svp-1')).includes('/'));assert.ok(setLabel(S.byId.get('me5-12')).includes('/84'));
if(S.sets.some(s=>s.code==='30C')) { const expected=S.catalog.filter(c=>S.setMap.get(c.set_id)?.code==='30C');assert.equal(search('30С').length,Math.min(expected.length,300));assert.deepEqual(search('30С'),search('30C'));assert.ok(search('30С 1').length); }  // cyrillic-ok: Russian UI
assert.ok(search('CRI').some(c=>c.id==='me4-12'));assert.ok(search('СRI 12').some(c=>c.id==='me4-12'));  // cyrillic-ok: Russian UI
assert.equal(search('').length,0);assert.equal(search('NOTASET 12').length,0);
assert.ok(search('25').every(c=>dexList(c.dex).includes(25)));
let count=0;
for(const c of S.catalog) {
 const set=S.setMap.get(c.set_id);
 if(!/promo/i.test(set?.name||''))continue;
 assert.ok(search(`${set.code || set.id} ${c.number}`).some(r=>r.id===c.id),c.id);
 assert.ok(resolveItem({set_code:set.code || set.id,number:c.number,name:c.name}).card,c.id);
 count++;
}
console.log('PASS: promo codes, compact numbers, batch/photo matching, normal search; '+count+' promo cards checked');
'''
subprocess.run(['node'],input=core+'\nconst fixture='+json.dumps(fixture)+';\n'+tests,text=True,check=True)
app=(root/'web/app.js').read_text()
lookup=app[app.index('function rLookup('):app.index('async function rPhoto(')]
refresh=app[app.index('function refreshAfterSync('):app.index("window.addEventListener('sync-status'")]
unsent=app[app.index('const unsent ='):app.index('async function header(')]
listener=app[app.index("window.addEventListener('collection-changed'"):app.index('// ---------- Start')]
ui_tests=r'''
const assert=require('node:assert/strict');
let opened=0,renders=0,timers=0,handler;
const UI={q:'CRI 12'}; const S={cards:[],wishlist:[],binders:[],incoming:[],owned:new Map([['pgo-17',1]])};
let nodes={};
const view={contains:e=>e===nodes['#sq'],set innerHTML(value){nodes['#sq']={value:UI.q,focus(){document.activeElement=this},matches:()=>true};}};
nodes['#lookupMore']={};nodes['#view']=view;nodes['#sf']={};nodes['#sres']={innerHTML:'',querySelectorAll:()=>[]};
const $=s=>nodes[s];const esc=s=>s;
const document={activeElement:null};const navigator={onLine:true};
const energy=Array.from({length:304},(_,i)=>({id:'energy-'+i}));S.owned.set('energy-303',1);
const search=(q,limit=300)=>q==='Energy'?energy.slice(0,limit):q==='CRI 12'?[{id:'me4-12'}]:q==='9'?[{id:'pgo-17'},{id:'base1-2'},{id:'base2-2'}]:[];
const tile=c=>`<div>${c.id}</div>`;const bindTiles=()=>{};const bindLatest=()=>{};const latestRelease=()=>"";const speciesHtml=()=>"";const cardDlg=()=>{opened++};
const render=()=>{renders++;rLookup('')};const header=()=>{};const runSync=()=>{};
let pushTimer=null;const clearTimeout=()=>{};const setTimeout=()=>{timers++};
const window={addEventListener:(name,fn)=>{handler=fn}};
'''
checks=r'''
rLookup('');assert.equal(opened,0,'initial query must not open dialog');
const input=nodes['#sq'];document.activeElement=input;
for(const text of ['CRI 1','CRI ','CR','C','']) {input.value=text;input.oninput();refreshAfterSync();assert.equal(nodes['#sq'],input);assert.equal(UI.q,text);assert.equal(opened,0);}
assert.equal(nodes['#sres'].innerHTML,'');
document.activeElement=null;refreshAfterSync();assert.equal(UI.q,'');assert.equal(opened,0);
nodes['#sq'].value='CRI 12';nodes['#sf'].onsubmit({preventDefault(){}});assert.equal(opened,0,'submit only shows results');
handler();assert.equal(timers,0,'pull without dirty records must not schedule another sync');
S.cards=[{dirty:1}];handler();assert.equal(timers,1);S.cards=[];S.wishlist=[{dirty:1}];handler();assert.equal(timers,2,'offline wishlist edit schedules sync');
// The "All / Owned / Missing" filter.
nodes['#sq'].value='9';nodes['#sq'].oninput();
let html=nodes['#sres'].innerHTML;
assert.ok(html.includes('Все 3')&&html.includes('Есть 1')&&html.includes('Нет 2'),html);  // cyrillic-ok: Russian UI
UI.scanOwn='have';nodes['#sq'].oninput();html=nodes['#sres'].innerHTML;
assert.ok(html.includes('pgo-17')&&!html.includes('base1-2'),html);
UI.scanOwn='miss';nodes['#sq'].oninput();html=nodes['#sres'].innerHTML;
assert.ok(!html.includes('<div>pgo-17')&&html.includes('base1-2')&&html.includes('base2-2'),html);
nodes['#sq'].value='CRI 12';nodes['#sq'].oninput();assert.ok(!nodes['#sres'].innerHTML.includes('data-own'),'one result — no filter');
UI.scanOwn='all';
nodes['#sq'].value='Energy';nodes['#sq'].oninput();html=nodes['#sres'].innerHTML;
assert.ok(html.includes('Все 304') && html.includes('Есть 1') && html.includes('id="lookupMore"') && !html.includes('<div>energy-303'));  // cyrillic-ok: Russian UI
UI.scanOwn='have';nodes['#sq'].oninput();html=nodes['#sres'].innerHTML;
assert.ok(html.includes('<div>energy-303') && !html.includes('id="lookupMore"'));
console.log('PASS: the All/Owned/Missing filter in search; delete CRI 12 during refresh, preserve input/focus, empty results, no automatic modal, no pull loop');
'''
subprocess.run(['node'],input=js()+ui_tests+lookup+refresh+unsent+listener+checks,text=True,check=True)
