"""A link to the author's other project (youonacard.com): the "About" landing pages and settings.

Checks the URL with UTM and the link placement, a new tab with rel="noopener", the text in all languages without the word Pokémon,
and that nothing is loaded from that site and the SW does not cache it. Reads files only, no browser.
"""
from html import unescape
from pathlib import Path
import json
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
BASE = ('https://youonacard.com/trading-card-of-me/?utm_source=poke.zifter.dev&utm_medium=referral'
        '&utm_campaign=cross_promo&utm_content=')
KEY = 'crossPromo.youOnACard'
errors = []


def check(ok, msg):
    if not ok:
        errors.append(msg)


def links(html):
    """All <a> to youonacard.com: (href without HTML escaping, all attributes, text)."""
    return [(unescape(m.group(1)), m.group(0), m.group(2))
            for m in re.finditer(r'<a href="(https://youonacard\.com[^"]*)"[^>]*>(.*?)</a>', html)]


def is_new_tab(tag):
    rel = re.search(r'rel="([^"]*)"', tag)
    return 'target="_blank"' in tag and rel and 'noopener' in rel.group(1).split() and 'noreferrer' not in rel.group(1)


dicts = json.loads(subprocess.run(['node', '--input-type=module'], cwd=ROOT, text=True, check=True,
                                  capture_output=True, input=r'''
import { LANG_INFO } from './web/langs.js';
import { DICTS, loadLang } from './web/i18n.js';
for (const code of Object.keys(LANG_INFO)) await loadLang(code);
console.log(JSON.stringify(DICTS));
''').stdout)
check(len(dicts) == 9, f'expected 9 languages, got {len(dicts)}')
for code, d in dicts.items():
    text = d.get(KEY, '')
    check(text.endswith('youonacard.com'), f'{code}: the link text has no youonacard.com: {text!r}')
    check(not re.search(r'pok[eé]mon', text, re.I), f'{code}: the link text has the word Pokémon: {text!r}')
    check(code == 'en' or text != dicts['en'][KEY], f'{code}: the link text is not translated')

# "About": one link on each language's landing page, utm_content=about, text in its own language.
for code, d in dicts.items():
    html = (WEB / code / 'index.html').read_text()
    found = links(html)
    check(len(found) == 1, f'{code}/: {len(found)} links to youonacard.com, one is needed')
    for href, tag, text in found:
        check(href == BASE + 'about', f'{code}/: wrong URL {href}')
        check(is_new_tab(tag), f'{code}/: the link does not open in a new tab with rel="noopener": {tag}')
        check(unescape(text) == d[KEY], f'{code}/: link text {text!r}')

# Settings: one link, utm_content=settings, the text from the dictionary.
app = (WEB / 'app.js').read_text()
const = re.search(r"const CROSS_PROMO = '([^']*)';", app)
check(const and unescape(const.group(1)) == BASE, 'app.js: CROSS_PROMO does not match the URL')
uses = re.findall(r'<a href="\$\{CROSS_PROMO\}(\w+)"[^>]*>\$\{t\(\'' + re.escape(KEY) + r'\'\)\}</a>', app)
check(uses == ['settings'], f'app.js: expected one settings link, found {uses}')
tag = re.search(r'<a href="\$\{CROSS_PROMO\}settings"[^>]*>', app)
check(tag and is_new_tab(tag.group(0)), 'app.js: the settings link does not open in a new tab with rel="noopener"')

# Nothing is loaded from the site: not in the SW, not in the CSP, not in src= or scripts, except the link itself.
check('youonacard' not in (WEB / 'sw.js').read_text(), 'sw.js mentions youonacard.com')
check('youonacard' not in (WEB / '_headers').read_text(), '_headers mentions youonacard.com')
for path in WEB.rglob('*'):
    if path.suffix not in ('.html', '.js', '.css') or 'vendor' in path.parts:
        continue
    text = path.read_text()
    check(not re.search(r'(src|srcset|import|url)\s*[=(]\s*["\']?https://youonacard', text),
          f'{path.relative_to(ROOT)}: something is loaded from youonacard.com')

if errors:
    print('FAIL:\n  ' + '\n  '.join(errors))
    sys.exit(1)
print('PASS: youonacard.com — landing pages in 9 languages (about), settings (settings), UTM, a new tab, no loads and no SW')
