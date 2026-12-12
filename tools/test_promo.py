"""Inviting new users: the "About" page, the invitation on someone else's collection page,
the empty collection welcome screen with install, and the language from the link (Chrome, clean profiles)."""
import shutil
import tempfile
from pathlib import Path

from test_upgrade import CHROME, ROOT, Server

HELPERS = """
const nativeFetch = window.fetch;
const $ = s => document.querySelector(s);
const report = text => nativeFetch('/result', {method:'POST', body:'RESULT ' + text});
async function until(test, what) {
  for (let i = 0; i < 400; i++) { if (test()) return; await new Promise(r => setTimeout(r, 25)); }
  throw Error('timeout: ' + what);
}
"""

# A regular script runs while the page is parsed — before the deferred app.js module. From a probe module the stub
# would be set after app.js, and the app could manage to request the real ./api/catalog.
# A real beforeinstallprompt from Chrome (manifest + SW) arrives at a random moment and would replace the test's fake
# event: "Install" would call prompt() of the real event, and the test would wait for the "install prompt" timeout.
APP_PRE = """<script>
(() => {
  const nativeFetch = window.fetch;
  window.fetch = async (url, opts) => url === './api/catalog' ? Response.json({ok:true,
    catalogCols:['card_id','name','set_id','number','dex','updated_at'],
    catalog:[['demo-1','Pikachu','demo','1','25',100]], sets:[], dex:[[25,'Pikachu',1]], packs:[]}) : nativeFetch(url, opts);
  addEventListener('beforeinstallprompt', e => { if (e.isTrusted) e.stopImmediatePropagation(); }, true);
})();
</script>"""

APP = """<script type="module">
import { getMeta } from './core.js';
""" + HELPERS + """
try {
  await until(() => $('.welcome #homeQuery'), 'welcome');
  if (!$('.welcome b').textContent.includes('first card')) throw Error('welcome not in English: ' + $('.welcome b').textContent);
  if (location.search) throw Error('install/lang left in URL: ' + location.search);
  if (await getMeta('lang') !== 'en') throw Error('link language not saved');
  let prompted = 0;
  const ev = new Event('beforeinstallprompt');
  ev.prompt = () => { prompted++; };
  ev.userChoice = Promise.resolve({outcome:'accepted'});
  window.dispatchEvent(ev);
  await until(() => $('#wInstall'), 'install button');
  $('#wInstall').click();
  await until(() => prompted === 1 && !$('#wInstall'), 'install prompt');
  if (document.querySelectorAll('#homeSearch').length !== 1 || $('#wFind') || !$('#homeShare') || $('.collection-summary #homeShare') ||
      $('.collection-summary') || $('#recentCards') || !$('.welcome').innerText.includes('Saved on this device') ||
      $('#binderPresets').checkVisibility()) throw Error('unexpected empty home');
  $('#wPhoto').click();
  await until(() => $('[data-mode=photo].on, [data-mode=photo][aria-pressed=true]'), 'photo mode');
  $('nav [data-tab=home]').click();
  $('#homeQuery').value = 'Pikachu';
  $('#homeSearch').requestSubmit();
  await until(() => $('.tile'), 'search result');
  $('.tile').click();
  $('#bAdd').click();
  await until(() => $('[data-rm]'), 'first addition');
  window.closeDlg();
  $('nav [data-tab=home]').click();
  if ($('.welcome') || !$('#recentCards article')?.textContent.includes('Pikachu') || !$('#homeShare') || $('.collection-summary #homeShare'))
    throw Error('first card not visible on guest home');
  await report('OK');
} catch (e) { await report(e.stack); }
</script>"""

SAVED_LANG = """<script type="module">
import { idb, setMeta } from './core.js';
""" + HELPERS + """
try {
  // An already chosen language is not changed by a link.
  if (!sessionStorage.seeded) {
    await until(() => $('nav [data-tab=home]'), 'nav');
    await setMeta('lang', 'ru');
    sessionStorage.seeded = 1;
    location.replace('saved.html?lang=en');
  } else {
    await until(() => $('.welcome #homeQuery'), 'welcome');
    if (!$('.welcome b').textContent.includes('первую')) throw Error('saved language overridden');  // cyrillic-ok: Russian UI
    await report('OK');
  }
} catch (e) { await report(e.stack); }
</script>"""

ABOUT = """<script type="module">
""" + HELPERS + """
window.addEventListener('load', async () => {
  try {
    const ru = location.pathname.endsWith('/ru/');
    if (document.documentElement.lang !== (ru ? 'ru' : 'en')) throw Error('landing language ' + location.href);
    if (!$('h1').textContent.includes(ru ? 'без сети' : 'offline')) throw Error('landing text not static');  // cyrillic-ok: Russian UI
    if (document.querySelector('link[rel=manifest]')) throw Error('landing must not install itself');
    const open = $('#openBtn').getAttribute('href');
    if (!open.startsWith('../?') || !open.includes('lang=' + (ru ? 'ru' : 'en'))) throw Error('open link without language: ' + open);
    if (ru && (location.search !== '?ref=tg-ru' || !open.endsWith('ref=tg-ru'))) throw Error('ref not kept: ' + location.search + ' ' + open);
    if (!$('#inApp').hidden) throw Error('in-app notice in regular browser');
    if (document.documentElement.scrollWidth > innerWidth) throw Error('landing overflow');
    const links = [...document.querySelectorAll('.lang-menu a')];
    if (links.length < 2 || !links.some(a => a.getAttribute('href') === '../ru/') || $('.lang-menu [aria-current=page]').lang !== document.documentElement.lang) throw Error('language menu');
    if (!/Unofficial|Неофициальный/.test(document.querySelector('footer').textContent)) throw Error('fan-project disclaimer missing');  // cyrillic-ok: Russian UI
    const ld = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent);
    if (ld['@type'] !== 'WebApplication' || ld.inLanguage !== document.documentElement.lang) throw Error('structured data');
    await report('OK');
  } catch (e) { await report(e.stack); }
});
</script>"""

SHARED = """<script>
""" + HELPERS + """
window.fetch = async (url, opts) => {
  if (location.hash === '#' + 'Z'.repeat(22)) return Response.json({ok:false}, {status:404});
  return Response.json({ok:true, name:'Trades', cards:[{card_id:'a',name:'Abra',set_name:'Demo',number:'2',qty:1,variant:'normal'}]});
};
window.addEventListener('load', async () => {
  try {
    await until(() => !$('.promo').hidden, 'promo');
    const link = $('.promo a');
    if (link.getAttribute('href') !== './about') throw Error('promo link');
    if (document.querySelector('link[rel=manifest]')) throw Error('shared page must not install the friend collection');
    if (document.documentElement.scrollWidth > innerWidth) throw Error('shared overflow');
    if (location.hash === '#' + 'Z'.repeat(22)) {
      if (!$('.promo h2') || !link.classList.contains('primary') || document.querySelector('article')) throw Error('missing link state');
    } else {
      if ($('.promo h2') || link.classList.contains('primary')) throw Error('promo too loud on a collection');
      if ($('.promo').getBoundingClientRect().bottom > document.querySelector('article').getBoundingClientRect().top) throw Error('promo below cards');
    }
    await report('OK');
  } catch (e) { await report(e.stack); }
});
</script>"""

if not Path(CHROME).exists():
    print('SKIP: no Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    web = root / 'web'
    shutil.copytree(ROOT / 'web', web)
    (web / 'sw.js').write_text('')
    index = (web / 'index.html').read_text()
    (web / 'index.html').write_text(index.replace('</body>', APP_PRE + APP + '</body>'))
    (web / 'saved.html').write_text(index.replace('</body>', APP_PRE + SAVED_LANG + '</body>'))
    for name, probe in [('en/index.html', ABOUT), ('ru/index.html', ABOUT), ('shared.html', SHARED)]:
        path = web / name
        path.write_text(path.read_text().replace('</body>', probe + '</body>'))
    (web / 'about-mobile.html').write_text('<iframe width="320" height="700" src="about.html?lang=en"></iframe>')
    (web / 'shared-mobile.html').write_text('<iframe width="320" height="700" src="shared.html#' + 'A' * 22 + '"></iframe>')
    server = Server(root)
    try:
        # /about redirects to the language landing page: ?lang= beats the browser language (Russian in tests), ?ref= is kept.
        urls = ['/web/index.html?install=1&lang=en', '/web/about.html?lang=en', '/web/about.html?ref=tg-ru', '/web/about-mobile.html',
                '/web/shared.html#' + 'A' * 22, '/web/shared.html#' + 'Z' * 22, '/web/shared-mobile.html']
        for i, url in enumerate(urls):
            result = server.run(url, root / f'profile{i}', timeout=40)
            assert result == 'RESULT OK', (url, result)
        # saved.html is a copy of index.html: a ?lang= link does not change a previously chosen language.
        result = server.run('/web/saved.html', root / 'profile-saved', timeout=40)
        assert result == 'RESULT OK', ('saved', result)
    finally:
        server.httpd.shutdown()
print('PASS: the "About" page, the invitation on the collection page, the welcome screen and install, the language from the link')
