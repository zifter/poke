"""Cardmarket: one product for different numbers does not take part in the estimate."""
from pathlib import Path
import subprocess
s=(Path(__file__).resolve().parents[1]/'src/Code.js').read_text()
t=r'''
const assert=require('node:assert/strict');
const make=(n,product)=>({id:'me06-'+n,localId:n,name:"Zinnia's Trust",set:{id:'me06',name:'Delta Reign'},pricing:{cardmarket:{unit:'EUR',idProduct:product,trend:.02},tcgplayer:{unit:'USD',holofoil:{marketPrice:30.06}}}});
const a=make('140',918935),b=make('103',918935),remote={cards:[a,b]};
dexFetch_=()=>[b];const checked=verifyDexPrices_([a],remote)[0];assert.equal(checked.cmIdentityIssue,true);
const row=Array(COLS.Catalog.length).fill('');row[CAT.name]=a.name;row[CAT.number]='140';row[CAT.set_name]='Delta Reign';
const price=tcgdexPrice_(checked,row);assert.deepEqual(price.slice(0,4),['','','','']);assert.equal(price[4],30.06);assert.match(price[6],/неоднозначный/);  // cyrillic-ok: catalog data marker
dexFetch_=()=>[make('103',100)];assert.equal(verifyDexPrices_([a],remote)[0].cmIdentityIssue,undefined);
dexFetch_=()=>[null];assert.equal(verifyDexPrices_([a],remote)[0].cmIdentityIssue,true);
assert.equal(verifyDexPrices_([a],{cards:[a]})[0].cmIdentityIssue,undefined);
assert.ok(tcgdexPrice_({...checked,pricing:{cardmarket:checked.pricing.cardmarket}},row),'clear contaminated price even without fallback');
console.log('PASS: duplicate product rejected; distinct numbers/prices safe; failed verification excludes CM; TCG retained');
'''
subprocess.run(['node'],input=s+t,text=True,check=True)
