"""Developer-facing text stays English: tools/check_cyrillic.py over all tracked files, plus its own rules.

Russian is allowed only in user-facing text (.cyrillic-allowlist), inside «guillemets» (quoted Russian UI text in docs),
on lines with a `cyrillic-ok: <reason>` marker, and in a language's own name (Русский).
"""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import check_cyrillic as cc  # noqa: E402

rules = [('web/i18n/ru.js', None), ('web/index.html', cc.re.compile('data-i18n'))]
bad = lambda path, text: cc.offending_lines(path, text, rules)  # noqa: E731
assert bad('web/app.js', '// Комментарий\nconst a = 1;\n') == [1], 'a Russian comment is caught'  # cyrillic-ok: test input
assert bad('web/app.js', "const re = /нет/; // cyrillic-ok: data marker\n") == [], 'the marker allows a line'
assert bad('docs/x.md', 'The label «Коллекция» is shown.\n') == [], 'guillemets allow quoted Russian'  # cyrillic-ok: test input
assert bad('docs/x.md', 'The «Коллекция» label and the Тест word.\n') == [1], 'only the quoted part is allowed'  # cyrillic-ok: test input
assert bad('README.md', '[Русский](README.ru.md)\n') == [], 'a language name is allowed'  # cyrillic-ok: test input
assert bad('web/i18n/ru.js', 'export const I18N_RU = { a: "Привет" };\n') == [], 'a whole-file entry'  # cyrillic-ok: test input
assert bad('web/index.html', '<span data-i18n="nav.home">Коллекция</span>\n<!-- Комментарий -->\n') == [2], 'a regex entry allows only matching lines'  # cyrillic-ok: test input
assert bad('tools/x.py', "print('Готово')\n") == [1], 'tool output is caught'  # cyrillic-ok: test input
print('PASS: check_cyrillic rules — comments and output caught; marker, «guillemets», language names, allowlist globs and regexes')

result = subprocess.run([sys.executable, str(ROOT / 'tools' / 'check_cyrillic.py')], cwd=ROOT, capture_output=True, text=True)
assert result.returncode == 0, result.stdout + result.stderr
print('PASS: no Cyrillic outside .cyrillic-allowlist in tracked files')
