"""Проверка сопоставления и очереди TCGdex без сети и Google."""
import pathlib
import subprocess
source = (pathlib.Path(__file__).resolve().parents[1] / 'src/Code.js').read_text()
tests = r'''
const assert = require('node:assert/strict');
systemActivity_=()=>{}; // Журнал проверяется отдельно в test_activity.py.
const row=Array(COLS.Catalog.length).fill('');
row[CAT.card_id]='me4-12';row[CAT.name]='Braixen';row[CAT.number]='12';row[CAT.set_name]='Chaos Rising';row[CAT.set_id]='me4';
const card={id:'me04-012',name:'Braixen',localId:'012',set:{id:'me04',name:'Chaos Rising'},variants:{reverse:true},pricing:{cardmarket:{unit:'EUR',trend:.03,avg30:.04,'trend-holo':.10,updated:'2026-11-21'},tcgplayer:{unit:'USD',normal:{marketPrice:.18},'reverse-holofoil':{marketPrice:.23},updated:'2026-11-21'}}};
let value=tcgdexPrice_(card,row);assert.deepEqual(value.slice(0,6),[.03,.04,'',.1,.18,.23]);assert.equal(value.length,COLS.Catalog.length-PRICE_FROM);assert.equal(value[8],'TCGdex');
for (const wrong of [{...card,name:'Delphox'},{...card,localId:'13'},{...card,set:{name:'Other set'}}]) assert.equal(tcgdexPrice_(wrong,row),null);
assert.equal(tcgdexPrice_({...card,pricing:{cardmarket:{unit:'USD',trend:20}}},row),null);
assert.equal(tcgdexPrice_({...card,variants:{reverse:false}},row)[3],'');
assert.equal(tcgdexPrice_({...card,pricing:{}},row),null);
let properties={JOB_fallback:JSON.stringify({queue:['me4'],date:'2026-11-22',failed:{},noPrices:[],updated:0})};
global.PropertiesService={getScriptProperties:()=>({getProperty:k=>properties[k],setProperty:(k,v)=>properties[k]=v})};
ensureSheet_=()=>{};
let rows=[row.slice()], snapshots=[];
const catalog={getLastRow:()=>rows.length+1,getRange:(r,c)=>({getValues:()=>rows.map(r=>r.slice()),setValues:v=>v.forEach((x,i)=>x.forEach((value,k)=>rows[i][c-1+k]=value))})};
const coll={getLastRow:()=>1};
const prices={getLastRow:()=>snapshots.length+1,getRange:()=>({setValues:v=>snapshots.push(...v)})};
global.SpreadsheetApp={getActive:()=>({getSheetByName:n=>({Catalog:catalog,Cards:coll,Prices:prices,Sets:{getLastRow:()=>2,getRange:()=>({getDisplayValues:()=>[['me4','Chaos Rising','','','','','2026/05/22']]})}})[n]})};
let fail=true;
dexFetch_=paths=>paths.map(p=>p==='/sets'?[{id:'me04',name:'Chaos Rising'}]:p.startsWith('/sets/')?{cards:[{id:card.id,name:card.name,localId:card.localId}]}:fail?null:card);
stepFallback_(()=>false);assert.deepEqual(job_('fallback').queue,['me4']);assert.equal(rows[0][CAT.cm_trend],'');assert.equal(properties.LAST_fallback,undefined);
fail=false;stepFallback_(()=>false);assert.equal(rows[0][CAT.cm_trend],.03);assert.equal(rows[0][CAT.price_source],'TCGdex');assert.equal(snapshots[0][5],'TCGdex');assert.deepEqual(job_('fallback').queue,[]);assert.ok(properties.LAST_fallback);
properties.JOB_fallback=JSON.stringify({queue:['me4'],date:'2026-11-22',failed:{},noPrices:[],updated:0});
stepFallback_(()=>false);assert.equal(snapshots.length,1,'fresh retry must not duplicate snapshots');
// Возобновление внутри сета: первый запуск обрабатывает 20 строк, второй — оставшуюся.
rows=Array.from({length:21},(_,i)=>{const r=row.slice();r[0]='me4-'+(i+1);r[CAT.number]=String(i+1);return r});snapshots=[];
properties.JOB_fallback=JSON.stringify({queue:['me4'],date:'2026-11-22',failed:{},noPrices:[],updated:0});
dexFetch_=paths=>paths.map(p=>p==='/sets'?[{id:'me04',name:'Chaos Rising'}]:p.startsWith('/sets/')?{cards:rows.map(r=>({id:'me04-'+r[CAT.number],localId:r[CAT.number],name:'Braixen'}))}:{...card,id:p.split('/').pop(),localId:p.split('-').pop()});
let checks=0;stepFallback_(()=>++checks>2);assert.equal(job_('fallback').cursor.offset,20);assert.equal(snapshots.length,20);
stepFallback_(()=>false);assert.equal(snapshots.length,21);assert.deepEqual(job_('fallback').queue,[]);
// Приоритет последних лет сохраняет старую очередь и курсор незавершённого сета.
properties.JOB_fallback=JSON.stringify({queue:['old','me4'],cursor:{set:'old',offset:20}});
withJobLock_=fn=>fn();stepFallback_=()=>{};status_=()=>({});
runFallback_({prioritizeRecent:true});assert.deepEqual(job_('fallback').queue,['me4','old']);assert.deepEqual(job_('fallback').cursor,{set:'old',offset:20});
console.log('PASS: exact identity, currencies, reverse variant, failure retained, price/source snapshot, fresh retry idempotent');
'''
subprocess.run(['node'],input=source+'\n'+tests,text=True,check=True)
