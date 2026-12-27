"""Collection changes update the dialog without closing or reopening it."""
from pathlib import Path
import subprocess
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from jsbundle import js  # noqa: E402
s=(Path(__file__).resolve().parents[1]/'web/app.js').read_text()
f=s[s.index('async function updateCardDlg('):s.index('// ---------- Pokédex ----------')]
t=r'''
const assert=require('node:assert/strict');
let dialogRevision=1, refreshed=0, rendered=0, selection, message;
const dialog={open:true,scrollTop:53,dataset:{incomingUid:'inc:1',variantPicked:''}}, binder={checked:true}, button={disabled:false};
const $=s=>s==='#dlg'?dialog:binder;
const document={querySelector:()=>({value:'holo'}),querySelectorAll:()=>[button]};
const render=()=>rendered++;const toast=s=>message=s;
const cardDlg=(c,state)=>{refreshed++;selection=state;dialog.scrollTop=0;dialogRevision++};
(async()=>{
 await updateCardDlg({},async()=>{assert.equal(button.disabled,true)},'−1');
 assert.equal(dialog.open,true);assert.equal(refreshed,1);assert.equal(rendered,1);assert.equal(dialog.scrollTop,53);assert.deepEqual(selection,{incomingUid:'inc:1',variant:'holo',picked:false,binder:true});assert.equal(button.disabled,false);
 await updateCardDlg({},async()=>{dialog.open=false},'Added');assert.equal(refreshed,1,'do not reopen after Close');
 dialog.open=true;await updateCardDlg({},async()=>{dialogRevision++},'Binder');assert.equal(refreshed,1,'do not replace another dialog');
 await updateCardDlg({},async()=>{throw Error('disk failure')},'');assert.match(message,/disk failure/);assert.equal(button.disabled,false);assert.equal(dialog.open,true);
 console.log('PASS: keep dialog, form and scroll; closed/new dialog race; failed write re-enables controls');
})().catch(e=>{console.error(e);process.exitCode=1});
'''
subprocess.run(['node'],input=js()+f+t,text=True,check=True)
