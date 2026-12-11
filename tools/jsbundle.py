"""Модули web/ одним скриптом для проверок в Node без import/export.

js('web/core.js', 'web/binders.js') → словари web/i18n/ru.js и en.js, web/i18n.js (t) + перечисленные модули, у каждого
убраны `export ` и строки `import … ;`. i18n.js идёт первым и один раз: на него ссылаются core.js,
binders.js, phash.js и др., а без импортов его имена должны быть объявлены заранее.
"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]


# Словари, которые i18n.js импортирует статически, и сам i18n.js.
I18N = ('web/langs.js', 'web/i18n/ru.js', 'web/i18n/en.js', 'web/i18n.js')


def strip(src):
    return re.sub(r'^import [^;]+;\n', '', src.replace('export ', ''), flags=re.M)


def js(*paths):
    return '\n'.join(strip((ROOT / p).read_text()) for p in (*I18N, *paths)) + '\n'
