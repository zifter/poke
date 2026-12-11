"""Ссылка на другой проект автора (youonacard.com): лендинги «О приложении» и настройки.

Проверяет адрес с UTM и местом ссылки, новую вкладку с rel="noopener", текст во всех языках без слова Pokémon
и то, что с того сайта ничего не грузится и SW его не кэширует. Только чтение файлов, без браузера.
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
    """Все <a> на youonacard.com: (href без HTML-экранирования, атрибуты целиком, текст)."""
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
check(len(dicts) == 9, f'ожидалось 9 языков, а их {len(dicts)}')
for code, d in dicts.items():
    text = d.get(KEY, '')
    check(text.endswith('youonacard.com'), f'{code}: текст ссылки без youonacard.com: {text!r}')
    check(not re.search(r'pok[eé]mon', text, re.I), f'{code}: в тексте ссылки слово Pokémon: {text!r}')
    check(code == 'en' or text != dicts['en'][KEY], f'{code}: текст ссылки не переведён')

# «О приложении»: по одной ссылке на лендинге каждого языка, utm_content=about, текст своего языка.
for code, d in dicts.items():
    html = (WEB / code / 'index.html').read_text()
    found = links(html)
    check(len(found) == 1, f'{code}/: ссылок на youonacard.com {len(found)}, нужна одна')
    for href, tag, text in found:
        check(href == BASE + 'about', f'{code}/: неверный адрес {href}')
        check(is_new_tab(tag), f'{code}/: ссылка не в новой вкладке с rel="noopener": {tag}')
        check(unescape(text) == d[KEY], f'{code}/: текст ссылки {text!r}')

# Настройки: одна ссылка, utm_content=settings, текст из словаря.
app = (WEB / 'app.js').read_text()
const = re.search(r"const CROSS_PROMO = '([^']*)';", app)
check(const and unescape(const.group(1)) == BASE, 'app.js: CROSS_PROMO не совпадает с адресом')
uses = re.findall(r'<a href="\$\{CROSS_PROMO\}(\w+)"[^>]*>\$\{t\(\'' + re.escape(KEY) + r'\'\)\}</a>', app)
check(uses == ['settings'], f'app.js: ожидалась одна ссылка settings, найдено {uses}')
tag = re.search(r'<a href="\$\{CROSS_PROMO\}settings"[^>]*>', app)
check(tag and is_new_tab(tag.group(0)), 'app.js: ссылка в настройках не в новой вкладке с rel="noopener"')

# С сайта ничего не грузим: не в SW, не в CSP, не в src= и не в скриптах, кроме самой ссылки.
check('youonacard' not in (WEB / 'sw.js').read_text(), 'sw.js упоминает youonacard.com')
check('youonacard' not in (WEB / '_headers').read_text(), '_headers упоминает youonacard.com')
for path in WEB.rglob('*'):
    if path.suffix not in ('.html', '.js', '.css') or 'vendor' in path.parts:
        continue
    text = path.read_text()
    check(not re.search(r'(src|srcset|import|url)\s*[=(]\s*["\']?https://youonacard', text),
          f'{path.relative_to(ROOT)}: что-то грузится с youonacard.com')

if errors:
    print('FAIL:\n  ' + '\n  '.join(errors))
    sys.exit(1)
print('PASS: youonacard.com — лендинги 9 языков (about), настройки (settings), UTM, новая вкладка, без загрузок и SW')
