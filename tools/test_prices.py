"""Price queue regressions without Google or network."""
import pathlib
import subprocess
source = (pathlib.Path(__file__).resolve().parents[1] / 'src/Code.js').read_text()
tests = r'''
const assert = require('node:assert/strict');
systemActivity_=()=>{}; // The log is checked separately in test_activity.py.
ensureSheet_=()=>{};
let properties = {JOB_prices:JSON.stringify({queue:['test'],date:'2026-11-22'})};
global.PropertiesService={getScriptProperties:()=>({getProperty:k=>properties[k],setProperty:(k,v)=>properties[k]=v})};
let block=[[10,11,9,'',12,'','old',1]], snapshots=[];
const catalog={getLastRow:()=>2,getRange:(r,c)=>({getValues:()=>c===1?[['test-1']]:block.map(r=>r.slice()),setValues:v=>block=v})};
const prices={getLastRow:()=>1,getRange:()=>({setValues:v=>snapshots.push(...v)})};
global.SpreadsheetApp={getActive:()=>({getSheetByName:n=>n==='Catalog'?catalog:prices})};
global.Utilities={sleep:()=>{}};
fetchAllJson_=()=>[null];
for(let i=1;i<=5;i++) {stepPrices_(()=>false);assert.deepEqual(job_('prices').queue,['test']);assert.equal(job_('prices').failed.test,i);assert.equal(properties.LAST_prices,undefined);}
fetchAllJson_=()=>[{data:[],totalCount:0}];stepPrices_(()=>false);
assert.deepEqual(job_('prices').queue,[]);assert.deepEqual(job_('prices').noPrices,['test']);assert.equal(block[0][0],10);assert.ok(properties.LAST_prices);
properties.JOB_prices=JSON.stringify({queue:['test'],date:'2026-11-22'});
fetchAllJson_=()=>[{data:[{id:'test-1',cardmarket:{prices:{trendPrice:20},updatedAt:'today'}}],totalCount:1}];
stepPrices_(()=>false);assert.equal(block[0][0],20);assert.equal(snapshots.length,1);assert.deepEqual(job_('prices').noPrices,[]);
properties.JOB_prices=JSON.stringify({queue:['test'],date:'2026-11-22'});
fetchAllJson_=()=>[{data:[{id:'test-1'}],totalCount:2}];stepPrices_(()=>false);assert.deepEqual(job_('prices').queue,['test']);assert.equal(block[0][0],20);
fetchAllJson_=()=>{throw Error('network')};stepPrices_(()=>false);assert.deepEqual(job_('prices').queue,['test']);
console.log('PASS: >4 failures retained; empty source explicit; old prices preserved; success snapshot; partial response and network exception retried');
'''
subprocess.run(['node'], input=source+'\n'+tests, text=True, check=True)
