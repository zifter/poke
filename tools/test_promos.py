"""Импорт дополнительного промосета: повторы не создают дубликаты."""
from pathlib import Path
import subprocess
source = (Path(__file__).resolve().parents[1] / 'src/Code.js').read_text()
tests = r'''
const assert=require('node:assert/strict');
systemActivity_=()=>{}; // Журнал проверяется отдельно в test_activity.py.
const card={id:'mep-079',localId:'079',name:'Charmeleon',set:{id:'mep',name:'MEP Black Star Promos'},category:'Pokemon',dexId:[5],pricing:{cardmarket:{unit:'EUR',trend:.47}}};
const row=promoCatalogRow_(card);assert.equal(row[CAT.number],'079');assert.equal(row[CAT.dex],'5');assert.equal(row[CAT.cm_trend],.47);assert.equal(row[CAT.image],'');assert.equal(promoCatalogRow_({...card,set:{id:'other'}}),null);
let properties={JOB_promos:JSON.stringify({queue:['mep'],failed:{}})}, rows=[],snapshots=[];
global.PropertiesService={getScriptProperties:()=>({getProperty:k=>properties[k],setProperty:(k,v)=>properties[k]=v})};
global.Utilities={formatDate:()=> '2026-11-22'};
const catalog={getLastRow:()=>rows.length+1,getRange:()=>({getValues:()=>rows,setValues:v=>rows.push(...v)})};
const prices={getLastRow:()=>snapshots.length+1,getRange:()=>({setValues:v=>snapshots.push(...v)})};
const sets={getLastRow:()=>2,getRange:()=>({getDisplayValues:()=>[['mep','MEP Black Star Promos','Mega Evolution','MEP',2,2,'2025/09/26']],setValues:()=>{}})};
global.SpreadsheetApp={getActive:()=>({getSheetByName:n=>({Catalog:catalog,Prices:prices,Sets:sets})[n]})};
let fail=true;dexFetch_=paths=>paths.map(p=>p.startsWith('/sets/')?{id:'mep',name:card.set.name,cards:[{id:'mep-079',localId:'079'},{id:'mep-080',localId:'080'}]}:p.endsWith('079')?card:fail?null:{...card,id:'mep-080',localId:'080'});
stepPromos_(()=>false);assert.equal(rows.length,1);assert.deepEqual(job_('promos').queue,['mep']);assert.equal(properties.LAST_promos,undefined);
fail=false;stepPromos_(()=>false);assert.equal(rows.length,2);assert.equal(snapshots.length,2);assert.deepEqual(job_('promos').queue,[]);
properties.JOB_promos=JSON.stringify({queue:['mep'],failed:{}});stepPromos_(()=>false);assert.equal(rows.length,2);assert.equal(snapshots.length,2);
assert.equal(promoNumber_('SWSH001'),'1');assert.equal(promoNumber_('001'),'1');assert.equal(promoNumber_('XY10a'),'10A');
assert.equal(promoCatalogRow_({...card,id:'svp-079',set:{id:'svp',name:'SVP Black Star Promos'}})[0],'svp-79');
assert.equal(promoCatalogRow_({...card,id:'hgssp-HGSS01',localId:'HGSS01',set:{id:'hgssp',name:'HGSS Black Star Promos'}})[CAT.set_id],'hsp');
assert.equal(PROMO_SETS['P-A'],undefined);
const setRows = [['mep', card.set.name, 'Mega Evolution', 'MEP', 2, 2]];
const supplementCatalog = {
  getLastRow: () => rows.length + 1,
  getRange: (_, column) => ({
    createTextFinder: id => ({ matchEntireCell: () => ({ findNext: () => rows.find(r => r[CAT.card_id] === id) }) }),
    getValues: () => rows.map(r => [r[column - 1]]),
    setValues: values => rows.push(...values),
  }),
};
const supplementSets = {
  getLastRow: () => 2,
  getRange: (_, column) => ({ getValues: () => setRows, setValues: ([v]) => setRows[0].splice(column - 1, v.length, ...v) }),
};
global.SpreadsheetApp = { flush: () => {}, getActive: () => ({ getSheetByName: n => n === 'Catalog' ? supplementCatalog : supplementSets }) };
supplementSpritzeePromo_();
const promo = rows.find(r => r[CAT.card_id] === 'mep-115');
assert.equal(promo[CAT.name], 'Spritzee');
assert.equal(promo[CAT.dex], '682');
assert.equal(promo[CAT.image], 'https://images.scrydex.com/pokemon/mep-115/small');
assert.equal(promo[CAT.rarity], 'Promo');
assert.equal(promo[CAT.cm_trend], '');
assert.deepEqual(setRows[0].slice(4), [3, 3]);
delete properties.CATALOG_MEP_115;
supplementSpritzeePromo_();
assert.equal(rows.filter(r => r[CAT.card_id] === 'mep-115').length, 1);
console.log('PASS: promo identity/number/prices; failed cards retained; repeat import no duplicates');
'''
subprocess.run(['node'],input=source+'\n'+tests,text=True,check=True)
