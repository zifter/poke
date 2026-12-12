"""Send a link on a dropped connection: a localized message with Retry, never a raw "Failed to fetch"."""
import shutil
import tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server

PROBE = """
<script type="module">
import { S, setMeta } from './core.js';
import { t } from './i18n.js';
const nativeFetch = window.fetch;
const links = [];
let creates = 0;
const fail = new Set();   // ops whose next request drops like a lost 4G connection
window.fetch = async (url, opts) => {
  if (url === './api/catalog') return Response.json({ok:true,
    catalogCols:['card_id','name','set_id','number','dex','updated_at'],
    catalog:[['demo-1','Pikachu','demo','1','25',100]], sets:[], dex:[[25,'Pikachu',1]], packs:[]});
  if (url === './api/drive/shares') {
    const data = JSON.parse(opts.body);
    if (fail.delete(data.op)) throw new TypeError('Failed to fetch');
    if (data.op === 'create') {
      creates++;
      links.push({id: crypto.randomUUID(), name: data.name});
      return Response.json({ok:true, id: links.at(-1).id});
    }
    if (data.op === 'short') return Response.json({ok:true, code: 'Z'.repeat(22)});
    return Response.json({ok:true, links, shortLinks:true});
  }
  if (String(url).startsWith('./api/drive/')) return Response.json({error:'unavailable'}, {status:503});
  return nativeFetch(url, opts);
};
const $ = selector => document.querySelector(selector);
async function until(test, what) {
  for (let i=0; i<200; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error('timeout: ' + what);
}
const raw = () => /Failed to fetch|TypeError/.test($('#dlgBody').textContent);
try {
  await until(() => $('#homeSearch'), 'home');
  await setMeta('driveProfile', {account:'a'.repeat(64), spreadsheetId:'sheet', importing:false});
  S.cards = [{uid:'alpha',card_id:'demo-1',name:'Pikachu',qty:1,number:'1',set_name:'Test',variant:'normal'}];
  $('nav [data-tab=home]').click();
  $('#homeShare').click();
  await until(() => $('[data-share=new]'), 'share menu');

  // The first list request drops: the screen says so in the UI language and offers Retry.
  fail.add('list');
  $('[data-share=new]').click();
  await until(() => $('#sharePanel [data-retry]'), 'retry after a failed list');
  if (!$('#sharePanel').textContent.includes(t('share.noConnection')) || raw()) throw Error('list error text: ' + $('#sharePanel').textContent);
  $('#sharePanel [data-retry]').click();
  await until(() => $('#sharePanel form') && !$('#sharePanel form').hidden, 'form after retry');

  // Create drops: the form keeps its title, Retry sends it once more.
  let form = $('#sharePanel form');
  form.elements.title.value = 'Summer trades';
  fail.add('create');
  form.requestSubmit();
  const status = $('#sharePanel [role=status]');
  await until(() => status.querySelector('[data-retry]'), 'retry after a failed create');
  if (!status.textContent.includes(t('share.noConnection')) || raw()) throw Error('create error text: ' + status.textContent);
  if (form.hidden || form.elements.title.value !== 'Summer trades' || creates !== 0) throw Error('form state lost');
  status.querySelector('[data-retry]').click();
  await until(() => $('[data-copy-new]') && !$('.share-ready').hidden, 'ready after retry');
  if (creates !== 1 || $('.share-ready b').textContent !== 'Summer trades') throw Error('created ' + creates);

  // The link is created but the list after it drops: Retry reloads the list and never makes a second link.
  $('[data-share-back]').click();
  await until(() => $('[data-share=new]'), 'menu again');
  $('[data-share=new]').click();
  await until(() => $('#sharePanel form') && !$('#sharePanel form').hidden, 'form again');
  form = $('#sharePanel form');
  form.elements.title.value = 'Second';
  fail.add('list');
  form.requestSubmit();
  const status2 = $('#sharePanel [role=status]');
  await until(() => status2.querySelector('[data-retry]'), 'retry after a failed refresh');
  if (raw()) throw Error('raw refresh error');
  status2.querySelector('[data-retry]').click();
  await until(() => $('[data-copy-new]') && !$('.share-ready').hidden, 'ready after refresh retry');
  if (creates !== 2 || $('.share-ready b').textContent !== 'Second') throw Error('duplicate create ' + creates);
  await nativeFetch('/result', {method:'POST', body:'RESULT OK'});
} catch (e) { await nativeFetch('/result', {method:'POST', body:'RESULT ' + e.stack}); }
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
    index = web / 'index.html'
    index.write_text(index.read_text().replace('</body>', PROBE + '</body>'))
    server = Server(root)
    try:
        result = server.run('/web/index.html', root / 'profile', timeout=30)
        assert result == 'RESULT OK', result
    finally:
        server.httpd.shutdown()
print('PASS: Send a link on a dropped connection shows a localized message with Retry and keeps the form')
