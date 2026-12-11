#!/usr/bin/env python3
"""Keep developer-facing text in English: fail on Cyrillic outside the allowlist.

  python3 tools/check_cyrillic.py            # check all tracked files
  python3 tools/check_cyrillic.py FILE...    # check the given files (pre-commit passes staged ones)
  python3 tools/check_cyrillic.py --report   # count Cyrillic lines per file, no failure

Russian belongs only in user-facing text: the UI dictionaries, pages built from them, README.ru.md
and test fixtures of Russian UI text. Everything else (code comments, docs, OpenSpec, logs, tool output)
is English. A line may still contain Cyrillic when:
  - the file matches a glob in .cyrillic-allowlist (whole file, or only lines matching the entry's regex);
  - the Cyrillic text is quoted in «guillemets» — quoted Russian UI text in docs;
  - the line carries a `cyrillic-ok` marker (with a short reason) — functional Russian strings in code;
  - the word is a language's own name (Русский).
"""
import fnmatch
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALLOWLIST = ROOT / '.cyrillic-allowlist'
CYRILLIC = re.compile('[\u0400-\u04FF]')
QUOTED = re.compile('«[^»]*»')
LANGUAGE_NAMES = ('Русский',)  # cyrillic-ok: a language's own name
MARKER = 'cyrillic-ok'


def load_allowlist():
    """[(glob, regex or None)] from .cyrillic-allowlist: `glob` or `glob :: regex`; # starts a comment."""
    rules = []
    for raw in ALLOWLIST.read_text(encoding='utf-8').splitlines():
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        glob, _, pattern = (part.strip() for part in line.partition('::'))
        rules.append((glob, re.compile(pattern) if pattern else None))
    return rules


def offending_lines(path, text, rules):
    """Line numbers with Cyrillic that no rule allows."""
    patterns = []
    for glob, pattern in rules:
        if fnmatch.fnmatch(path, glob):
            if pattern is None:
                return []
            patterns.append(pattern)
    bad = []
    for number, line in enumerate(text.splitlines(), 1):
        if not CYRILLIC.search(line) or MARKER in line or any(p.search(line) for p in patterns):
            continue
        rest = QUOTED.sub('', line)
        for name in LANGUAGE_NAMES:
            rest = rest.replace(name, '')
        if CYRILLIC.search(rest):
            bad.append(number)
    return bad


def tracked_files():
    out = subprocess.run(['git', 'ls-files'], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return out.split()


def read_text(path):
    try:
        return (ROOT / path).read_text(encoding='utf-8')
    except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
        return None


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    report = '--report' in sys.argv
    rules = load_allowlist()
    files = args or tracked_files()
    failed = 0
    for path in sorted(files):
        text = read_text(path)
        if text is None:
            continue
        if report:
            count = sum(1 for line in text.splitlines() if CYRILLIC.search(line))
            if count:
                print(f'{count:5} {path}')
            continue
        bad = offending_lines(path, text, rules)
        if bad:
            failed += len(bad)
            lines = text.splitlines()
            for number in bad[:5]:
                print(f'{path}:{number}: {lines[number - 1].strip()[:120]}')
            if len(bad) > 5:
                print(f'{path}: … {len(bad) - 5} more lines')
    if failed:
        print(f'\n{failed} line(s) with Cyrillic outside the allowlist. Developer-facing text is English;'
              ' Russian UI text goes to web/i18n/ru.js. If the Russian is intentional, quote it in «»,'
              ' add a `cyrillic-ok: <reason>` marker or an entry in .cyrillic-allowlist.')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
