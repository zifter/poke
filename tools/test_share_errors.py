"""Send a link and My links without the network: the form opens with no request, the last known list shows at once,
and a dropped connection gives a localized message with Retry, never a raw "Failed to fetch"."""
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
let creates = 0, requests = 0;
// Ops whose next request drops like a dead connection after a Wi-Fi -> mobile switch (one entry per dropped request);
// 'landed' creates the link on the server and then loses the answer.
const drops = [];
const fail = { add: op => drops.push(op) };
const take = op => { const i = drops.indexOf(op); if (i < 0) return false; drops.splice(i, 1); return true; };
window.fetch = async (url, opts) => {
  if (url === './api/catalog') return Response.json({ok:true,
    catalogCols:['card_id','name','set_id','number','dex','updated_at'],
    catalog:[['demo-1','Pikachu','demo','1','25',100]], sets:[], dex:[[25,'Pikachu',1]], packs:[]});
  if (url === './api/drive/shares') {
    requests++;
    const data = JSON.parse(opts.body);
    if (take(data.op)) throw new TypeError('Failed to fetch');
    if (data.op === 'create') {
      creates++;
      links.push({id: crypto.randomUUID(), name: data.name, days: data.expiresDays || null});
      if (take('landed')) throw new TypeError('Failed to fetch');
      return Response.json({ok:true, id: links.at(-1).id});
    }
    if (data.op === 'revoke') links.splice(links.findIndex(link => link.id === data.id), 1);
    if (data.op === 'short') return Response.json({ok:true, code: 'Z'.repeat(22)});
    return Response.json({ok:true, links, shortLinks:true, expiry:true, reissue:true});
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
const shown = () => $('#sharePanel form') && !$('#sharePanel form').hidden;
async function open(mode) {
  $('[data-share-back]')?.click();
  await until(() => $('[data-share=' + mode + ']'), 'menu');
  $('[data-share=' + mode + ']').click();
}
try {
  await until(() => $('#homeSearch'), 'home');
  await setMeta('driveProfile', {account:'a'.repeat(64), spreadsheetId:'sheet', importing:false});
  S.cards = [{uid:'alpha',card_id:'demo-1',name:'Pikachu',qty:1,number:'1',set_name:'Test',variant:'normal'}];
  $('nav [data-tab=home]').click();
  $('#homeShare').click();

  // Send a link opens at once and makes no request: the form does not depend on the link list.
  await open('new');
  await until(shown, 'form without network');
  if (requests !== 0 || $('#sharePanel [data-expiry]').hidden) throw Error('the form asked the server: ' + requests);

  // Create drops twice (the automatic retry too): the form keeps its title, Retry sends it once more.
  let form = $('#sharePanel form');
  form.elements.title.value = 'Summer trades';
  fail.add('create'); fail.add('create');
  form.requestSubmit();
  let status = $('#sharePanel [role=status]');
  await until(() => status.querySelector('[data-retry]'), 'retry after a failed create');
  if (!status.textContent.includes(t('share.noConnection')) || raw()) throw Error('create error text: ' + status.textContent);
  if (form.hidden || form.elements.title.value !== 'Summer trades' || creates !== 0) throw Error('form state lost');
  status.querySelector('[data-retry]').click();
  await until(() => $('[data-copy-new]') && !$('.share-ready').hidden, 'ready after retry');
  if (creates !== 1 || $('.share-ready b').textContent !== 'Summer trades') throw Error('created ' + creates);

  // The link is created but the list after it drops: Retry reloads the list and never makes a second link.
  await open('new');
  await until(shown, 'form again');
  form = $('#sharePanel form');
  form.elements.title.value = 'Second';
  fail.add('list');
  form.requestSubmit();
  status = $('#sharePanel [role=status]');
  await until(() => status.querySelector('[data-retry]'), 'retry after a failed refresh');
  if (raw()) throw Error('raw refresh error');
  status.querySelector('[data-retry]').click();
  await until(() => $('[data-copy-new]') && !$('.share-ready').hidden, 'ready after refresh retry');
  if (creates !== 2 || $('.share-ready b').textContent !== 'Second') throw Error('duplicate create ' + creates);

  // My links while the refresh drops: the last known list at once, a "may be outdated" note with Retry.
  fail.add('list');
  await open('links');
  await until(() => $('[data-outdated]') && !$('[data-outdated]').hidden, 'outdated note');
  if (document.querySelectorAll('[data-links] .share-link').length !== 2) throw Error('cached list');
  if (!$('[data-outdated]').textContent.includes(t('share.outdated')) || raw()) throw Error('note ' + $('[data-outdated]').textContent);
  $('[data-outdated] [data-retry]').click();
  await until(() => $('[data-outdated]').hidden, 'note gone after retry');

  // Revoke drops: the list stays, Retry revokes without asking again.
  let asked = 0;
  window.confirm = () => { asked++; return true; };
  fail.add('revoke');
  $('[data-stop]').click();
  status = $('#sharePanel [role=status]');
  await until(() => status.querySelector('[data-retry]'), 'retry after a failed revoke');
  if (!status.textContent.includes(t('share.noConnection')) || links.length !== 2) throw Error('revoke error');
  status.querySelector('[data-retry]').click();
  await until(() => document.querySelectorAll('[data-links] .share-link').length === 1, 'revoked after retry');
  if (asked !== 1 || links.length !== 1) throw Error('revoke retry ' + asked);

  // A stale connection after a Wi-Fi -> mobile switch: the first POST drops, the automatic retry creates the link
  // without any Retry button.
  async function create(title) {
    await open('new');
    await until(shown, 'form for ' + title);
    const form = $('#sharePanel form');
    form.elements.title.value = title;
    form.requestSubmit();
    return { form, status: $('#sharePanel [role=status]') };
  }
  let before = creates;
  fail.add('create');
  ({ status } = await create('Auto'));
  await until(() => !$('.share-ready').hidden && $('.share-ready b')?.textContent === 'Auto', 'auto retry');
  if (creates !== before + 1 || status.querySelector('[data-retry]') || raw()) throw Error('auto retry ' + (creates - before));
  // The first POST landed and only its answer was lost: the list shows the new link, so no second create.
  before = creates;
  fail.add('landed');
  ({ status } = await create('Landed'));
  await until(() => !$('.share-ready').hidden && $('.share-ready b')?.textContent === 'Landed', 'landed link');
  if (creates !== before + 1 || links.filter(link => link.name === 'Landed').length !== 1) throw Error('duplicate after a lost answer');
  // The list before the retry drops too: the no-connection message with Retry, the form kept, nothing created.
  before = creates;
  fail.add('create'); fail.add('list');
  ({ form, status } = await create('Offline'));
  await until(() => status.querySelector('[data-retry]'), 'retry after create and list drop');
  if (!status.textContent.includes(t('share.noConnection')) || form.elements.title.value !== 'Offline' || creates !== before)
    throw Error('second failure ' + status.textContent);
  status.querySelector('[data-retry]').click();
  await until(() => !$('.share-ready').hidden && $('.share-ready b')?.textContent === 'Offline', 'retry after second failure');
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
print('PASS: Send a link opens with no request; a dropped create retries once by itself (no duplicate when the first POST landed); create, list and revoke on a dropped connection — a localized message, Retry, form kept')
