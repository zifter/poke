"""Importing an additional promo set: repeats do not create duplicates."""
from pathlib import Path
import subprocess
source = (Path(__file__).resolve().parents[1] / 'src/Code.js').read_text()
tests = r'''
const assert=require('node:assert/strict');
systemActivity_=()=>{}; // The log is checked separately in test_activity.py.
const card={id:'mep-079',localId:'079',name:'Charmeleon',set:{id:'mep',name:'MEP Black Star Promos'},category:'Pokemon',dexId:[5],pricing:{cardmarket:{unit:'EUR',trend:.47}}};
const row=promoCatalogRow_(card);assert.equal(row[CAT.number],'079');assert.equal(row[CAT.dex],'5');assert.equal(row[CAT.cm_trend],.47);assert.equal(row[CAT.image],'');assert.equal(promoCatalogRow_({...card,set:{id:'other'}}),null);
let properties={JOB_promos:JSON.stringify({queue:['mep'],failed:{}})}, rows=[],snapshots=[];
global.PropertiesService={getScriptProperties:()=>({getProperty:k=>properties[k],setProperty:(k,v)=>properties[k]=v})};
global.Utilities={formatDate:()=> '2026-11-22'};
const catalog={getLastRow:()=>rows.length+1,getRange:()=>({getValues:()=>rows,setValues:v=>rows.push(...v)})};
const prices={getLastRow:()=>snapshots.length+1,getRange:()=>({setValues:v=>snapshots.push(...v)})};
const sets={getLastRow:()=>2,getRange:()=>({getDisplayValues:()=>[['mep','MEP Black Star Promos','Mega Evolution','MEP',2,2,'2025/09/26']],setValues:()=>{},setNumberFormat:()=>{}})};
global.SpreadsheetApp={getActive:()=>({getSheetByName:n=>({Catalog:catalog,Prices:prices,Sets:sets})[n]})};
let fail=true;dexFetch_=paths=>paths.map(p=>p.startsWith('/sets/')?{id:'mep',name:card.set.name,cards:[{id:'mep-079',localId:'079'},{id:'mep-080',localId:'080'}]}:p.endsWith('079')?card:fail?null:{...card,id:'mep-080',localId:'080'});
stepPromos_(()=>false);assert.equal(rows.length,1);assert.deepEqual(job_('promos').queue,['mep']);assert.equal(properties.LAST_promos,undefined);
fail=false;stepPromos_(()=>false);assert.equal(rows.length,2);assert.equal(snapshots.length,2);assert.deepEqual(job_('promos').queue,[]);
properties.JOB_promos=JSON.stringify({queue:['mep'],failed:{}});stepPromos_(()=>false);assert.equal(rows.length,2);assert.equal(snapshots.length,2);
assert.equal(promoNumber_('SWSH001'),'1');assert.equal(promoNumber_('001'),'1');assert.equal(promoNumber_('XY10a'),'10A');
assert.equal(promoCatalogRow_({...card,id:'svp-079',set:{id:'svp',name:'SVP Black Star Promos'}})[0],'svp-79');
assert.equal(promoCatalogRow_({...card,id:'hgssp-HGSS01',localId:'HGSS01',set:{id:'hgssp',name:'HGSS Black Star Promos'}})[CAT.set_id],'hsp');
assert.equal(PROMO_SETS['P-A'],undefined);
const energy={id:'mee-010',localId:'010',name:'Basic Fire Energy',category:'Energy',energyType:'Normal',rarity:'Common',set:{id:'mee',name:'Mega Evolution Energy'},pricing:{cardmarket:{unit:'EUR',trend:.08}}};
const er=promoCatalogRow_(energy,{serie:{name:'Mega Evolution'}});assert.equal(er[0],'mee-10');assert.equal(er[CAT.number],'10');assert.equal(er[CAT.set_code],'MEE');assert.equal(er[CAT.dex_kind],'basicEnergy');assert.equal(er[CAT.series],'Mega Evolution');
assert.equal(promoCatalogRow_({...energy,id:'sve-017',localId:'017',name:'Grass Energy',rarity:'',set:{id:'sve',name:'Scarlet & Violet Energy'}})[0],'sve-17');
assert.equal(promoCatalogRow_({...energy,rarity:''})[CAT.rarity],'');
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
// Unnumbered energies (TCGplayer via tcgcsv): rows, prices, a repeat run, an empty answer.
{
  const cat = [], hist = [], setVals = [['swsh9', 'Brilliant Stars', 'Sword & Shield', 'BRS'], ['sm1', 'Sun & Moon', 'Sun & Moon', 'SUM']];
  const products = g => g === 2948 ? [
    { productId: 264250, name: 'Lightning Energy (2022 Unnumbered)', imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/264250_200w.jpg', url: 'https://www.tcgplayer.com/product/264250', extendedData: [{ name: 'Rarity', value: 'Common' }] },
    { productId: 1, name: 'Lightning Energy', extendedData: [{ name: 'Number', value: '170/172' }] },
    { productId: 2, name: 'Arceus V', extendedData: [{ name: 'Number', value: '122/172' }] },
  ] : g === 1863 ? [{ productId: 3, name: 'Fairy Energy (2017 Unnumbered)', imageUrl: 'x_200w.jpg' }] : [];
  let market = 0.31, down = false;
  const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
  global.UrlFetchApp = { fetchAll: reqs => reqs.map(r => {
    const [, g, kind] = r.url.match(/\/(\d+)\/(products|prices)$/);
    if (down) return resp(500, {});
    return resp(200, { results: kind === 'products' ? products(Number(g)) : [{ productId: 264250, subTypeName: 'Normal', marketPrice: market }, { productId: 3, subTypeName: 'Holofoil', marketPrice: 0 }] });
  }) };
  global.Utilities = { formatDate: () => '2026-12-02' };
  const catalogSheet = {
    getLastRow: () => cat.length + 1,
    getRange: (r, c, h, w) => ({
      getValues: () => c === 1 && w === 1 ? cat.map(x => [x[0]]) : [cat[r - 2].slice(c - 1, c - 1 + w)],
      setValues: v => { if (r === cat.length + 2) cat.push(...v); else v[0].forEach((x, k) => { cat[r - 2][c - 1 + k] = x; }); },
    }),
  };
  const setsSheet = { getLastRow: () => setVals.length + 1, getRange: () => ({ getDisplayValues: () => setVals }) };
  const pricesSheet = { getLastRow: () => hist.length + 1, getRange: () => ({ setValues: v => hist.push(...v) }) };
  global.SpreadsheetApp = { getActive: () => ({ getSheetByName: n => ({ Catalog: catalogSheet, Sets: setsSheet, Prices: pricesSheet })[n] }) };
  assert.deepEqual(importUnnumberedEnergy_(), { added: 2, updated: 0, failed: 0 });
  const l = cat.find(r => r[0] === 'swsh9-energy-lightning');
  assert.equal(l[CAT.name], 'Lightning Energy'); assert.equal(l[CAT.number], ''); assert.equal(l[CAT.set_code], 'BRS');
  assert.equal(l[CAT.dex_kind], 'basicEnergy'); assert.equal(l[CAT.supertype], 'Energy'); assert.equal(l[CAT.tcg_market], 0.31);
  assert.equal(l[CAT.image], 'https://tcgplayer-cdn.tcgplayer.com/product/264250_400w.jpg'); assert.equal(l[CAT.price_source], 'TCGplayer');
  const f = cat.find(r => r[0] === 'sm1-energy-fairy'); assert.equal(f[CAT.tcg_market], ''); assert.equal(f[CAT.set_name], 'Sun & Moon');
  assert.equal(hist.length, 1);
  market = 0.4;
  assert.deepEqual(importUnnumberedEnergy_(), { added: 0, updated: 1, failed: 0 });
  assert.equal(cat.length, 2); assert.equal(l[CAT.tcg_market], 0.4); assert.equal(l[CAT.name], 'Lightning Energy');
  down = true;
  assert.deepEqual(importUnnumberedEnergy_(), { added: 0, updated: 0, failed: 2 });
  assert.equal(l[CAT.tcg_market], 0.4);
}
console.log('PASS: promo identity/number/prices; failed cards retained; repeat import no duplicates; unnumbered energy rows, price refresh, failure keeps price');
'''
subprocess.run(['node'],input=source+'\n'+tests,text=True,check=True)
