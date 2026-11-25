"""Модули web/ одним скриптом для проверок в Node без import/export.

js('web/core.js', 'web/binders.js') → web/i18n.js (словари и t) + перечисленные модули, у каждого
убраны `export ` и строки `import … ;`. i18n.js идёт первым и один раз: на него ссылаются core.js,
binders.js, phash.js и др., а без импортов его имена должны быть объявлены заранее.
"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]


def strip(src):
    return re.sub(r'^import [^;]+;\n', '', src.replace('export ', ''), flags=re.M)


def js(*paths):
    return '\n'.join(strip((ROOT / p).read_text()) for p in ('web/i18n.js', *paths)) + '\n'
