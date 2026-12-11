import pathlib,subprocess
source=(pathlib.Path(__file__).resolve().parents[1] / 'src/Code.js').read_text()
tests=r'''
const assert = require('node:assert/strict');
let locked=false, released=0, flushes=0;
global.LockService={getScriptLock:()=>({tryLock:()=>!locked,releaseLock:()=>released++})};
global.SpreadsheetApp={flush:()=>flushes++};
assert.equal(withJobLock_(()=>42),42);
assert.throws(()=>withJobLock_(()=>{throw Error('failed')}),/failed/);
assert.equal(released,2); assert.equal(flushes,2);
locked=true; let ran=false;
assert.throws(()=>withJobLock_(()=>{ran=true}),/уже выполняется/); assert.equal(ran,false);  // cyrillic-ok: Russian UI
locked=false;
const row=(id,t,price,other)=>{const r=Array(COLS.Catalog.length).fill('');r[0]=id;r[CAT.updated_at]=t;r[CAT.cm_trend]=price;r[CAT.tcg_market]=other;return r};
global.PropertiesService={getScriptProperties:()=>({getProperty:()=>null,setProperty:()=>{}})};
let input=[row('a',10,5,''),row('a',20,'',7),row('b',1,3,''),row('a',5,1,2),row('',0,'','')];
let written,cleared,backups=0;
const sheet={getLastRow:()=>input.length+1,getRange:(r,c,n,w)=>({getValues:()=>input,setValues:v=>{written=v},clearContent:()=>{cleared={r,n}}}),copyTo:()=>{backups++;return {setName:()=>{}}}};
SpreadsheetApp.getActive=()=>({getSheetByName:()=>sheet});
deduplicateCatalog_();
assert.equal(backups,1);assert.equal(written.length,2);
assert.equal(written[0][CAT.cm_trend],5);assert.equal(written[0][CAT.tcg_market],7);
assert.deepEqual(cleared,{r:4,n:3});assert.ok(written[0][CAT.updated_at]>20);
input=written;written=undefined;deduplicateCatalog_();assert.equal(backups,1);assert.equal(written,undefined);
console.log('PASS: lock exclusion/release; duplicate merge preserves prices; backup; idempotence');
'''
subprocess.run(['node'],input=source+'\n'+tests,text=True,check=True)
