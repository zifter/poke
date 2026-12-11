"""web/ modules as one script for Node checks without import/export.

js('web/core.js', 'web/binders.js') → the web/i18n/ru.js and en.js dictionaries, web/i18n.js (t) + the listed modules, each
with `export ` and `import … ;` lines removed. i18n.js goes first and once: core.js,
binders.js, phash.js and others refer to it, and without imports its names must be declared in advance.
"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]


# The dictionaries i18n.js imports statically, and i18n.js itself.
I18N = ('web/langs.js', 'web/i18n/ru.js', 'web/i18n/en.js', 'web/i18n.js')


def strip(src):
    return re.sub(r'^import [^;]+;\n', '', src.replace('export ', ''), flags=re.M)


def js(*paths):
    return '\n'.join(strip((ROOT / p).read_text()) for p in (*I18N, *paths)) + '\n'
