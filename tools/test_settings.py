"""Проверки шифрования и синхронизации двух устройств; Node.js без зависимостей."""
from pathlib import Path
import subprocess
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402
root = Path(__file__).resolve().parents[1]
source = js('web/shared-settings.js')
backend = (root / 'src/Code.js').read_text()
tests = r'''
const assert = require('node:assert/strict');
(async () => {
 const original={geminiKey:'test-secret-not-real',model:'test-model'};
 const a=await seal(original,'token-A'),b=await seal(original,'token-A');
 assert.notEqual(a.data,b.data); assert.ok(!JSON.stringify(a).includes(original.geminiKey));
 assert.deepEqual(await unseal(a,'token-A'),original);
 await assert.rejects(unseal(a,'token-B'));
 await assert.rejects(unseal({...a,data:a.data.slice(0,-4)+'AAAA'},'token-A'));
 let remote=null,fail=false,beforeReply=null;
 const api=async(action,req)=>{
   if(fail) throw Error('offline');
   if(action==='saveSettings' && (!remote || req.settings.updatedAt>remote.updatedAt ||
      (req.settings.updatedAt===remote.updatedAt && req.settings.id>remote.id))) remote=structuredClone(req.settings);
   if(beforeReply) {const fn=beforeReply;beforeReply=null;await fn();}
   return {settings:structuredClone(remote)};
 };
 const device=legacy=>{
   const m=new Map(Object.entries({token:'token-A',syncUrl:'test-url',...legacy}));
   return {m,app:sharedSettings({get:async(k,d)=>structuredClone(m.has(k)?m.get(k):d),set:async(k,v)=>m.set(k,structuredClone(v)),compare:async(k,id,v)=>{if(m.get(k)?.id!==id)return false;m.set(k,structuredClone(v));return true;},api})};
 };
 const first=device({geminiKey:original.geminiKey,geminiModel:original.model});
 await first.app.sync(); assert.ok(remote); assert.equal(first.m.get('sharedSettings').dirty,false);
 const second=device({}); await second.app.sync(); assert.deepEqual(await second.app.values(),original);
 fail=true;await second.app.stage({...original,model:'offline-model'});await assert.rejects(second.app.sync());
 assert.equal(second.m.get('sharedSettings').dirty,true);
 fail=false;await second.app.sync();await first.app.sync();assert.equal((await first.app.values()).model,'offline-model');
 await second.app.stage({geminiKey:'',model:'cleared'});await second.app.sync();await first.app.sync();assert.equal((await first.app.values()).geminiKey,'');
 await second.app.stage(original);
 beforeReply=()=>second.app.stage({...original,model:'edited-during-request'});
 await second.app.sync();assert.equal(second.m.get('sharedSettings').dirty,true);
 await second.app.sync();assert.equal(second.m.get('sharedSettings').dirty,false);
 const good=structuredClone(remote);remote.envelope.data='AAAA';
 const preserved=await first.app.values();await assert.rejects(first.app.sync());assert.deepEqual(await first.app.values(),preserved);remote=good;
 console.log('PASS: AES-GCM, wrong key/tampering, migration, two devices, offline retry, deletion, concurrent edit, corrupted remote');
})();
'''
subprocess.run(['node'],input=source+'\n'+tests,text=True,check=True)
backend_tests = r'''
const assert = require('node:assert/strict');
let saved='',writes=0;
const sheet={getLastRow:()=>saved?2:1,getRange:()=>({getValue:()=>saved,setValue:v=>{saved=v;writes++}})};
global.SpreadsheetApp={getActive:()=>({getSheetByName:()=>sheet}),flush:()=>{}};
global.LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})};
ensureSheet_=()=>{};
const doc={id:'a',updatedAt:Date.now(),envelope:{v:1,salt:'AAAAAAAAAAAAAAAAAAAAAA==',iv:'AAAAAAAAAAAAAAAA',data:'AAAAAAAAAAAAAAAAAAAAAAAA'},plaintext:'must-not-save'};
assert.equal(saveSettings_({settings:doc}).settings.id,'a');assert.ok(!saved.includes('must-not-save'));
saveSettings_({settings:{...doc,updatedAt:doc.updatedAt-1,id:'old'}});assert.equal(writes,1);
assert.throws(()=>saveSettings_({settings:{...doc,envelope:{...doc.envelope,data:'bad'}}}));
global.PropertiesService={getScriptProperties:()=>({getProperty:()=> 'correct'})};
global.ContentService={MimeType:{JSON:'json'},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})};
for(const action of ['settings','saveSettings']) assert.equal(doPost({postData:{contents:JSON.stringify({action,token:'wrong',settings:doc})}}).error,'bad token');
assert.equal(writes,1);
console.log('PASS: server validation, field allowlist, stale update, auth rejection before access');
'''
subprocess.run(['node'],input=backend+'\n'+backend_tests,text=True,check=True)
