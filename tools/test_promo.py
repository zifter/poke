"""Приглашение новых пользователей: страница «О приложении», приглашение на странице чужой коллекции,
приветствие пустой коллекции с установкой и язык из ссылки (Chrome, чистые профили)."""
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

# Обычный скрипт выполняется при разборе страницы — раньше отложенного модуля app.js. Из модуля-пробы заглушка
# ставилась бы после app.js, и приложение могло успеть запросить настоящий ./api/catalog.
# Настоящий beforeinstallprompt от Chrome (манифест + SW) приходит в случайный момент и подменял бы поддельное
# событие теста: «Установить» вызывало prompt() настоящего события, и тест ждал тайм-аут «install prompt».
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
  await until(() => $('#wFind'), 'welcome');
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
  $('#wFind').click();
  if (document.activeElement !== $('#homeQuery')) throw Error('find does not focus search');
  $('#wPhoto').click();
  await until(() => $('[data-mode=photo].on, [data-mode=photo][aria-pressed=true]'), 'photo mode');
  await report('OK');
} catch (e) { await report(e.stack); }
</script>"""

SAVED_LANG = """<script type="module">
import { idb, setMeta } from './core.js';
""" + HELPERS + """
try {
  // Уже выбранный язык не меняется ссылкой.
  if (!sessionStorage.seeded) {
    await until(() => $('nav [data-tab=home]'), 'nav');
    await setMeta('lang', 'ru');
    sessionStorage.seeded = 1;
    location.replace('saved.html?lang=en');
  } else {
    await until(() => $('#wFind'), 'welcome');
    if (!$('.welcome b').textContent.includes('первую')) throw Error('saved language overridden');
    await report('OK');
  }
} catch (e) { await report(e.stack); }
</script>"""

ABOUT = """<script type="module">
""" + HELPERS + """
window.addEventListener('load', async () => {
  try {
    await until(() => $('h1').textContent, 'render');
    if (document.documentElement.lang !== 'en' || !$('h1').textContent.includes('offline')) throw Error('about language');
    if (document.querySelector('link[rel=manifest]')) throw Error('about must not install itself');
    if (!/lang=en$/.test($('#openBtn').getAttribute('href'))) throw Error('open link without language: ' + $('#openBtn').href);
    if (!$('#inApp').hidden) throw Error('in-app notice in regular browser');
    if (document.querySelectorAll('[data-t]:empty').length) throw Error('untranslated keys');
    if ([...document.querySelectorAll('[data-t]')].some(el => /^(about|promo)\\./.test(el.textContent))) throw Error('missing key');
    if (document.documentElement.scrollWidth > innerWidth) throw Error('about overflow');
    $('[data-lang=ru]').click();
    await until(() => $('h1').textContent.includes('без сети'), 'switch to ru');
    if (!$('h1').textContent.includes('без сети') || !/lang=ru$/.test($('#openBtn').getAttribute('href'))) throw Error('switch to ru');
    if (!location.search.includes('lang=ru')) throw Error('language not kept in URL');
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
    print('SKIP: нет Chrome')
    raise SystemExit(0)
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    web = root / 'web'
    shutil.copytree(ROOT / 'web', web)
    (web / 'sw.js').write_text('')
    index = (web / 'index.html').read_text()
    (web / 'index.html').write_text(index.replace('</body>', APP_PRE + APP + '</body>'))
    (web / 'saved.html').write_text(index.replace('</body>', APP_PRE + SAVED_LANG + '</body>'))
    for name, probe in [('about.html', ABOUT), ('shared.html', SHARED)]:
        path = web / name
        path.write_text(path.read_text().replace('</body>', probe + '</body>'))
    (web / 'about-mobile.html').write_text('<iframe width="320" height="700" src="about.html?lang=en"></iframe>')
    (web / 'shared-mobile.html').write_text('<iframe width="320" height="700" src="shared.html#' + 'A' * 22 + '"></iframe>')
    server = Server(root)
    try:
        urls = ['/web/index.html?install=1&lang=en', '/web/about.html?lang=en', '/web/about-mobile.html',
                '/web/shared.html#' + 'A' * 22, '/web/shared.html#' + 'Z' * 22, '/web/shared-mobile.html']
        for i, url in enumerate(urls):
            result = server.run(url, root / f'profile{i}', timeout=40)
            assert result == 'RESULT OK', (url, result)
        # saved.html — копия index.html: язык, выбранный раньше, ссылка ?lang= не меняет.
        result = server.run('/web/saved.html', root / 'profile-saved', timeout=40)
        assert result == 'RESULT OK', ('saved', result)
    finally:
        server.httpd.shutdown()
print('PASS: страница «О приложении», приглашение на странице коллекции, приветствие и установка, язык из ссылки')
