"""Creating a selective link and anonymous viewing in a separate Chrome window."""
import shutil
import tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server

OWNER = """
<script type="module">
import { S, setMeta } from './core.js';
const nativeFetch = window.fetch;
let releaseCatalog;
const catalogReady = new Promise(resolve => { releaseCatalog = resolve; });
const links = [];
window.fetch = async (url, opts) => {
  if (url === './api/catalog') {
    await catalogReady;
    return Response.json({ok:true,
    catalogCols:['card_id','name','set_id','number','dex','updated_at'],
    catalog:[['demo-1','Pikachu','demo','1','25',100]], sets:[], dex:[[25,'Pikachu',1]], packs:[]});
  }
  if (!String(url).startsWith('https://script.google.com/')) return nativeFetch(url, opts);
  const data = JSON.parse(opts.body);
  if (data.token !== 'owner' || data.action !== 'shares') throw Error('unexpected request');
  if (data.op === 'create') {
    if (data.ids === null && data.name !== 'Вся коллекция') throw Error('full name');  // cyrillic-ok: Russian UI
    if (data.ids !== null && data.name !== 'Summer trades') throw Error('selection name');
    if (data.ids !== null && JSON.stringify(data.ids) !== '["alpha"]') throw Error('wrong selection');
    if (data.expiresDays !== undefined && data.expiresDays !== 30) throw Error('expiresDays ' + data.expiresDays);
    links.push({id:crypto.randomUUID(), name:data.name, expires: data.expiresDays ? Date.now() + data.expiresDays * 864e5 : null, days: data.expiresDays || null});
  }
  if (data.op === 'revoke') links.splice(links.findIndex(row => row.id === data.id), 1);
  if (data.op === 'reissue') {
    const row = links.find(link => link.id === data.id);
    row.id = crypto.randomUUID(); window.reissued = (window.reissued || 0) + 1;
    return Response.json({ok:true, id: row.id});
  }
  return Response.json({ok:true, expiry:true, reissue:true, links, id: data.op === 'create' ? links.at(-1).id : undefined});
};
const $ = selector => document.querySelector(selector);
async function until(test) {
  for (let i=0; i<200; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error('timeout');
}
try {
  await until(() => $('#firstSync'));
  if (!$('#homeShare')) throw Error('offline sharing unavailable before catalog');
  S.cards = [{uid:'local',card_id:'demo-1',name:'Pikachu',qty:1,variant:'normal'}];
  $('nav [data-tab=home]').click();
  $('#allCards').click();
  if (!$('#ownGallery article')) throw Error('missing local card without catalog');
  S.cards = [];
  $('.gallery-back').click();
  releaseCatalog();
  await until(() => $('#homeSearch'));
  if ($('#homeTrades') || !$('#homeShare') || $('.collection-summary')) throw Error('guest summary');
  await setMeta('token','owner');
  window.dispatchEvent(new Event('offline'));
  await until(() => !$('#syncState').textContent);
  S.byId.get('demo-1').cm_trend = 12.5;
  S.cards = [{uid:'alpha',card_id:'demo-1',name:'Pikachu',qty:2,number:'15',set_name:'Test',variant:'normal'}];
  $('nav [data-tab=home]').click();
  const box = $('#homeShare').getBoundingClientRect();
  const summary = $('.collection-summary').getBoundingClientRect();
  if (box.left < summary.left || box.right > summary.right || box.bottom > summary.bottom || box.height < 44)
    throw Error('share button outside summary or too small');
  if (box.top < 0 || box.bottom > Math.min(innerHeight, 560) || box.bottom > $('#homeSearch').getBoundingClientRect().top)
    throw Error('share button below search or outside initial viewport');
  if (!$('.collection-count strong')?.textContent.includes('25')) throw Error('missing total for two copies');
  if (!$('#ownGallery .li') || $('.range-total').checkVisibility()) throw Error('expected compact summary');
  $('details.collection-count summary').click();
  if (!$('.range-total').checkVisibility()) throw Error('missing price details');
  S.cards[0].dirty = 1;
  Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
  window.dispatchEvent(new Event('offline'));
  await until(() => $('#syncState').textContent.startsWith('1 · ') && $('#syncState').title.includes('ждут сети: 1'));  // cyrillic-ok: Russian UI
  delete navigator.onLine;
  const saved = S.cards;
  S.cards = [...Array.from({length:301}, (_,i) => ({uid:String(i),card_id:'other',name:'Pidgey',set_name:'Test',number:'1',qty:1,variant:'normal'})), ...saved];
  $('nav [data-tab=home]').click();
  if (document.querySelectorAll('#ownGallery .li').length !== 302) throw Error('truncated local gallery');
  const order = $('#ownGallery select[name=order]');
  order.value = 'expensive'; order.dispatchEvent(new Event('input',{bubbles:true}));
  if ($('#ownGallery .li b').textContent !== 'Pikachu') throw Error('local price order');
  S.cards = saved;
  $('nav [data-tab=home]').click();
  $('#homeShare').click();
  async function choose(mode) {
    $('[data-share-back]')?.click();
    await until(() => $('[data-share=near]'));
    if ($('#sharePanel form') || $('.share-trades')) throw Error('unexpected content in chooser');
    $('[data-share=' + mode + ']').click();
    if (mode === 'near') return until(() => $('[data-offline-show]'));
    // Send a link opens at once from local state; My links waits for the backend list.
    await until(() => mode === 'new' ? $('#sharePanel form') && !$('#sharePanel form').hidden : $('[data-links]')?.textContent);
    if ($('#sharePanel details')) throw Error('unexpected disclosure');
    return $('#sharePanel form');
  }
  await choose('near');
  let form = await choose('new');
  const dialog = $('#dlg');
  if (innerHeight >= 700 && (dialog.scrollHeight > dialog.clientHeight || dialog.scrollWidth > dialog.clientWidth))
    throw Error('link form overflows');
  if (form.hidden || !$('.share-library').hidden) throw Error('new link screen');
  window.confirm = () => true;
  if (!$('[data-visible]')?.textContent.trim() || !form.elements.title.placeholder ||
      !form.elements.expires.offsetWidth || form.elements.expires.value || $('#homeTrades'))
    throw Error('expected read-only sharing with visible settings and no expiry');
  if (form.elements.title.required || form.elements.title.value) throw Error('expected blank optional title');
  form.elements.title.value = '   ';
  form.requestSubmit();
  await until(() => $('[data-copy-new]'));
  await choose('links');
  $('[data-stop]').click();
  await until(() => !document.querySelector('[data-stop]'));
  form = await choose('new');
  form.querySelector('[value=selected]').click();
  $('[data-picker] .tile-action').click();
  const search = $('[data-picker] [name=query]');
  search.value = 'no match';
  search.dispatchEvent(new Event('input',{bubbles:true}));
  if ($('[data-picker] article') || !$('.picker-footer span').textContent.includes('1')) throw Error('lost selection');
  $('.picker-footer .primary').click();
  form.elements.title.value = ' Summer trades ';
  form.requestSubmit();
  await until(() => $('[data-copy-new]'));
  if ($('.share-link b').textContent !== 'Summer trades' || form.elements.title.value) throw Error('custom title');
  let copied;
  Object.defineProperty(navigator,'clipboard',{value:{writeText: async value => { copied = value; }}});
  await until(() => $('.share-ready a'));
  $('[data-copy-new]').click();
  if (new URL(copied).origin !== 'https://poke.zifter.dev' || new URL(copied).pathname !== '/shared') throw Error('share domain');
  const code = new URL(copied).hash.slice(3);
  const bytes = atob(code.replaceAll('-','+').replaceAll('_','/'));
  const hex = [...bytes].map(c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  if (code.length !== 22 || hex !== links[0].id.replaceAll('-','') || copied.includes('owner')) throw Error('copy');
  await choose('links');
  $('[data-stop]').click();
  await until(() => !document.querySelector('[data-stop]'));
  // Expiry: the select is shown for a backend that supports it; 30 days goes to create and shows in the list.
  form = await choose('new');
  const expires = form.querySelector('[data-expiry]');
  if (expires.hidden || form.elements.expires.options.length !== 4 || form.elements.expires.value !== '') throw Error('expiry select');
  form.querySelector('[value=all]').click();
  form.elements.title.value = '';
  form.elements.expires.value = '30';
  form.requestSubmit();
  await until(() => $('[data-copy-new]'));
  if (!$('.share-link .share-expiry')?.textContent.trim()) throw Error('missing expiry date');
  if (form.elements.expires.value !== '') throw Error('expiry select not reset');
  // Reissue: confirmed, one request, the new link is offered at once; cancelled, nothing happens.
  await choose('links');
  window.confirm = () => false;
  $('[data-stop]').click();
  if (!links.length) throw Error('revoked without confirmation');
  $('[data-reissue]').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  if (window.reissued) throw Error('reissued without confirmation');
  window.confirm = () => true;
  const oldId = links[0].id;
  $('[data-reissue]').click();
  await until(() => window.reissued === 1 && !$('.share-ready').hidden && $('.share-ready').dataset.id === links[0].id);
  if (links[0].id === oldId || !$('[role=status]').textContent.trim()) throw Error('reissue');
  await choose('links');
  $('[data-stop]').click();
  await until(() => !document.querySelector('[data-stop]'));
  await nativeFetch('/result',{method:'POST',body:'RESULT OK'});
} catch(e) { await nativeFetch('/result',{method:'POST',body:'RESULT '+e.stack}); }
</script>
"""

VIEWER = """
<script>
const nativeFetch = window.fetch;
let reads = 0, rankReads = 0;
window.fetch = async (url, opts) => {
  if (url === './api/price-ranks') {
    rankReads++;
    return Response.json({ ranks: [['p',1,5],['a',3,3]] });
  }
  reads++;
  if (location.hash.startsWith('#s.')) {
    // An old link to the owner's sheet goes through the Worker, not straight to Apps Script.
    if (url !== './api/shared/legacy/00000000-0000-0000-0000-000000000000') throw Error('short script ' + url);
  } else if (location.hash === '#'+'Z'.repeat(22)) {
    if (url !== './api/shared/resolve' || opts.headers['x-share-code'] !== 'Z'.repeat(22)) throw Error('short drive');
  } else if (url !== './api/shared/resolve' || opts.headers['x-share-link'] !== 'a'.repeat(64) + '/' + 'b'.repeat(36) ||
             opts.method !== 'POST') throw Error('long drive: the old direct link goes in a header, not in a path: ' + url);
  if (opts.credentials !== 'omit' || opts.cache !== 'no-store') throw Error('public request');
  return Response.json({ok:true, name:'Trades', cards:[
    {card_id:'p',image:'https://images.pokemontcg.io/base1/58.png',name:'Pikachu',set_name:'Demo',number:'10',qty:2,variant:'reverse'},
    {card_id:'a',name:'Abra',set_name:'Demo',number:'2',qty:4,variant:'normal'},
    {name:'Flabébé',set_name:'Promo',number:'1',qty:1,variant:'holo'},
  ]});
};
window.addEventListener('load', async () => {
  try {
    for (let i=0;i<100 && !document.querySelector('article');i++) await new Promise(r=>setTimeout(r,25));
    const form = document.querySelector('.gallery-layout'), inputs = form.elements;
    if (document.documentElement.scrollWidth > innerWidth) throw Error('viewer layout overflow');
    if (inputs.copies) throw Error('obsolete duplicates control');
    if (innerWidth > 640) {
      if (inputs.order.getBoundingClientRect().right >= document.querySelector('article').getBoundingClientRect().left)
        throw Error('expected filters on the left');
    } else {
      if (!inputs.query.offsetWidth || inputs.order.offsetWidth) throw Error('search must be visible above collapsed filters');
      form.querySelector('.gallery-toggle').click();
    }
    if (!inputs.query.offsetWidth || !form.querySelector('[type=reset]').hidden)
      throw Error('reset should only show with active conditions');
    if (document.querySelector('.trade-bar') || form.hidden || document.title !== 'Trades') throw Error('viewer failed');
    const change = (key, value) => {
      inputs[key].value = value;
      inputs[key].dispatchEvent(new Event('input',{bubbles:true}));
    };
    const expect = names => {
      const shown = [...document.querySelectorAll('article h2')].map(h => h.textContent).join(',');
      if (shown !== names) throw Error('expected ' + names + ', got ' + shown);
    };
    if ([...document.querySelectorAll('article small')].some(s=>s.textContent.includes('×1'))) throw Error('single copy multiplier');
    document.querySelector('article .tile-action').click();
    if (!document.querySelector('#viewer[open] .viewer-cap')?.textContent.includes('Pikachu')) throw Error('missing viewer');
    document.querySelector('.viewer-close').click();
    change('order','cheap');
    for (let i=0;i<100 && document.querySelector('article h2')?.textContent !== 'Abra';i++) await new Promise(r=>setTimeout(r,10));
    expect('Abra,Pikachu,Flabébé');
    change('order','expensive'); expect('Pikachu,Abra,Flabébé');
    if (rankReads !== 1) throw Error('rank cache');
    change('order','number'); expect('Abra,Pikachu,Flabébé');
    change('order','name'); expect('Abra,Flabébé,Pikachu');
    change('order','qty'); expect('Abra,Pikachu,Flabébé');
    change('query','FLABEBE promo #1'); expect('Flabébé');
    change('query',''); change('variant','reverse'); expect('Pikachu');
    change('set','Promo'); expect('');
    if (form.querySelector('[type=reset]').hidden) throw Error('missing reset');
    form.reset(); await Promise.resolve(); expect('Pikachu,Abra,Flabébé');
    if (reads !== 1 || !document.querySelector('[role=status]').textContent.includes('7')) throw Error('unexpected reads or quantity');
    if (location.hash.includes('aaaa')) {
      throw Error('the account id stayed in the address');
    }
    if (location.hash.length === 23 && location.hash !== '#' + 'Z'.repeat(22)) {
      // An old direct link: the address became the short code SHA-256('<account>/<id>')[0:16] in base64url.
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('a'.repeat(64) + '/' + 'b'.repeat(36))));
      const code = btoa(String.fromCharCode(...digest.slice(0, 16))).replaceAll('+','-').replaceAll('/','_').slice(0, 22);
      if (location.hash !== '#' + code) throw Error('short code address ' + location.hash);
    }
    await nativeFetch('/result',{method:'POST',body:'RESULT OK'});
  } catch(e) { await nativeFetch('/result',{method:'POST',body:'RESULT '+e.stack}); }
});
</script>
"""

if not Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    web = root / 'web'
    shutil.copytree(ROOT / 'web', web)
    (web / 'sw.js').write_text('')
    for name, probe in [('index.html', OWNER), ('shared.html', VIEWER)]:
        path = web / name
        path.write_text(path.read_text().replace('</body>', probe + '</body>'))
    share_url = '/web/shared.html#d/' + 'a' * 64 + '/' + 'b' * 36
    (web / 'mobile.html').write_text(f'<iframe width="360" height="800" src="{share_url}"></iframe>')
    (web / 'desktop.html').write_text(f'<iframe width="1080" height="800" src="{share_url}"></iframe>')
    (web / 'owner-mobile.html').write_text('<iframe width="320" height="700" src="index.html"></iframe>')
    server = Server(root)
    try:
        for i, url in enumerate(['/web/index.html', '/web/owner-mobile.html', '/web/mobile.html', '/web/desktop.html', '/web/shared.html#s.' + 'A'*22, '/web/shared.html#' + 'Z'*22]):
            result = server.run(url, root / f'profile{i}', timeout=30)
            assert result == 'RESULT OK', result
    finally:
        server.httpd.shutdown()
print('PASS: choosing a card, creating, copying and revoking a link, viewing in a clean profile')
