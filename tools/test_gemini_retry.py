"""Checks Gemini retries on fake HTTP responses, without sending photos."""
from pathlib import Path
import subprocess
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402
source = js('web/gemini-retry.js')
test = r'''
import assert from 'node:assert/strict';
const ok={candidates:[{content:{parts:[{text:JSON.stringify({cards:[{name:'Braixen',number:'12'}]})}]}}]};
async function run(sequence, options={}) {
 const calls=[],messages=[],waits=[];
 const promise=generateWithFallback({key:'test',model:'gemini-3.5-flash-lite',parts:[{text:'test'}],schema:{type:'object'},online:()=>true,wait:async ms=>waits.push(ms),onStatus:s=>messages.push(s),
 request:async (url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});const r=sequence.shift();if(!r)throw Error('too many calls');return {status:r[0],ok:r[0]===200,json:async()=>r[1]||{error:{message:'overload'}}}},...options});
 return {promise,calls,messages,waits};
}
let r=await run([[503],[503],[200,ok]]);assert.equal((await r.promise)[0].name,'Braixen');assert.equal(r.calls.length,3);assert.ok(r.calls[2].url.includes('gemini-3.8-flash'));assert.deepEqual(r.waits,[2000]);
r=await run([[503],[503],[503],[200,ok]]);await r.promise;assert.ok(r.calls[3].url.includes('gemini-3.1-flash-lite'));
for(const code of [401,402,403]) {r=await run([[code]]);await assert.rejects(r.promise);assert.equal(r.calls.length,1);}
r=await run([[429],[200,ok]]);await r.promise;assert.equal(r.calls.length,2);
r=await run([[404],[200,ok]]);await r.promise;assert.equal(r.calls.length,2);
r=await run([[400,{error:{message:'Unknown name mediaResolution'}}],[200,ok]]);await r.promise;assert.equal(r.calls[1].body.generationConfig.mediaResolution,undefined);assert.equal(r.calls[1].body.generationConfig.responseJsonSchema,undefined);
r=await run([[400,{error:{message:'invalid image'}}]]);await assert.rejects(r.promise,/invalid image/);assert.equal(r.calls.length,1);
r=await run([[503],[503],[503],[503]]);await assert.rejects(r.promise,/Все доступные модели/);assert.equal(r.calls.length,4);  // cyrillic-ok: Russian UI
r=await run([],{online:()=>false});await assert.rejects(r.promise,/Нет сети/);assert.equal(r.calls.length,0);  // cyrillic-ok: Russian UI
let count=0;r=await run([],{timeoutMs:1,request:async (url,{signal})=>{count++;if(count===1)return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(Error(),{name:'AbortError'}))));return {status:200,ok:true,json:async()=>ok}}});await r.promise;assert.equal(count,2);
r=await run([[200,{candidates:[{content:{parts:[{text:'not JSON'}]}}]}]]);await assert.rejects(r.promise,/прочитать/);assert.equal(r.calls.length,1);  // cyrillic-ok: Russian UI
console.log('PASS: overload retry/fallback, quota/404, auth/billing stop, compatible config, offline, timeout, bounded attempts, invalid result');
'''
subprocess.run(['node','--input-type=module'],input=source+'\n'+test,text=True,check=True)
