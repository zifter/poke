"""Исключения gitleaks (.gitleaks.toml): пропускается только известный публичный идентификатор и только в своём файле.

На синтетических файлах: известный токен Web Analytics в web/telemetry.js — не находка; тот же токен в другом файле
и другой похожий ключ в web/telemetry.js — находки (условие исключения — AND пути и значения, а не OR).
Нужен gitleaks: из PATH или из окружения pre-commit (~/.cache/pre-commit); без него — SKIP.
"""
import glob, os, pathlib, shutil, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
binary = shutil.which('gitleaks') or next(iter(sorted(glob.glob(os.path.expanduser('~/.cache/pre-commit/*/golangenv*/bin/gitleaks')))), None)
if not binary:
    print('SKIP: нет gitleaks')
    sys.exit(0)

KNOWN = 'e121129c5f9e4c7da12072beb38e2367'
OTHER = 'f0e1d2c3b4a5968778695a4b3c2d1e0f'
line = "export const WEB_ANALYTICS_TOKEN = '{}';   // web analytics site token\n"


def findings(files):
    with tempfile.TemporaryDirectory() as tmp:
        root = pathlib.Path(tmp)
        for name, text in files.items():
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_text(text)
        report = root / 'report.json'
        subprocess.run([binary, 'dir', '.', '--config', str(ROOT / '.gitleaks.toml'), '--no-banner', '--exit-code', '0',
                        '--report-format', 'json', '--report-path', str(report)], check=True, capture_output=True, cwd=root)
        import json
        return sorted(pathlib.Path(f['File']).as_posix().removeprefix('./') for f in json.loads(report.read_text() or '[]')
                      if pathlib.Path(f['File']).name != 'report.json')


assert findings({'web/other.js': line.format(OTHER)}) == ['web/other.js'], 'детектор должен видеть такой ключ'
assert findings({'web/telemetry.js': line.format(KNOWN)}) == [], 'известный публичный токен в своём файле'
assert findings({'web/other.js': line.format(KNOWN)}) == ['web/other.js'], 'тот же токен в другом файле — находка'
assert findings({'web/telemetry.js': line.format(OTHER)}) == ['web/telemetry.js'], 'другой ключ в telemetry.js — находка (AND, не OR)'
print('PASS: .gitleaks.toml — исключение только для известного токена в web/telemetry.js (AND пути и значения)')
