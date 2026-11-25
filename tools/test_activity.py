"""Журнал: серверная идемпотентность/пагинация и чистые локальные изменения."""
from pathlib import Path
import subprocess
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402
root=Path(__file__).resolve().parents[1]
server=(root/'src/Code.js').read_text()
checks=r'''
const assert=require('node:assert/strict');
let data=[COLS.Activity],locks=0;
const sh={getLastRow:()=>data.length,getRange:(row,col,n=1,m=1)=>({
 getValues:()=>data.slice(row-1,row-1+n).map(r=>r.slice(col-1,col-1+m)),
 setValues:values=>{values.forEach((v,i)=>data[row-1+i]=v);return {setFontWeight:()=>{}}}
})};
global.SpreadsheetApp={getActive:()=>({getSheetByName:()=>sh})};
withJobLock_=f=>{locks++;return f()};
const event={id:'one',group_id:'group',device_id:'device',occurred_at:1,category:'collection',action:'add',details:{changes:[{uid:'u',card_id:'x',name:'Pikachu',set_id:'s',number:'1',before:null,after:{qty:1,variant:'normal',in_binder:true}}],token:'must not survive',geminiKey:'must not survive'},token:'secret'};
activityPush_({events:[event,event]});assert.equal(data.length,2);activityPush_({events:[event]});assert.equal(data.length,2,'lost response retry');assert.equal(locks,2);
let page=activityPull_({cursor:0});assert.equal(page.events.length,1);assert.equal(page.cursor,1);assert.equal(page.more,false);assert.equal(page.events[0].details.token,undefined);assert.equal(page.events[0].token,undefined);
assert.throws(()=>activityPush_({events:[event,{...event,id:'bad!',details:{}}]}));assert.equal(data.length,2,'whole batch validated before write');
for(let i=0;i<210;i++)appendActivity_([{...event,id:'id-'+i}]);
page=activityPull_({cursor:0});assert.equal(page.events.length,200);assert.equal(page.more,true);
page=activityPull_({cursor:page.cursor});assert.equal(page.events.length,11);assert.equal(page.more,false);assert.equal(activityPull_({cursor:211}).events.length,0);
assert.throws(()=>activityPull_({cursor:212}));
console.log('PASS: locked append; duplicate/retry; cursor pages; validation; secrets excluded');
'''
subprocess.run(['node'],input=server+checks,text=True,check=True)
core=js('web/core.js')
checks=r'''
const assert=require('node:assert/strict');
const before=[{uid:'a',card_id:'a',name:'Pikachu',qty:1,variant:'normal',in_binder:true}];
const rows=[{...before[0],qty:0,in_binder:false}];
const changes=collectionChanges(before,rows);assert.equal(changes[0].before.qty,1);assert.equal(changes[0].after.qty,0);assert.equal(changes[0].before.in_binder,true);assert.equal(changes[0].after.in_binder,false);
assert.equal(collectionChanges(before,before).length,0);
const events=activityEvents('collection','batch',{changes:Array(65).fill(changes[0])},'device','group');assert.deepEqual(events.map(e=>e.details.changes.length),[30,30,5]);assert.equal(new Set(events.map(e=>e.id)).size,3);assert.equal(new Set(events.map(e=>e.group_id)).size,1);assert.ok(events.every(e=>e.dirty));
console.log('PASS: before/after, last copy and binder, no-op, batch chunks/group IDs');
'''
subprocess.run(['node'],input=core+checks,text=True,check=True)
