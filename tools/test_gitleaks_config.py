"""gitleaks allowlist (.gitleaks.toml): only the known public identifier is allowed, and only in its own file.

On synthetic files: the known Web Analytics token in web/telemetry.js is not a finding; the same token in another file
and a different key of the same shape in web/telemetry.js are findings (the allowlist is AND of path and value, not OR).
Needs gitleaks from PATH or the pre-commit environment (~/.cache/pre-commit); without it the test is skipped.
"""
import glob, os, pathlib, shutil, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
binary = shutil.which('gitleaks') or next(iter(sorted(glob.glob(os.path.expanduser('~/.cache/pre-commit/*/golangenv*/bin/gitleaks')))), None)
if not binary:
    print('SKIP: no gitleaks')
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


assert findings({'web/other.js': line.format(OTHER)}) == ['web/other.js'], 'the detector must see such a key'
assert findings({'web/telemetry.js': line.format(KNOWN)}) == [], 'the known public token in its own file'
assert findings({'web/other.js': line.format(KNOWN)}) == ['web/other.js'], 'the same token in another file is a finding'
assert findings({'web/telemetry.js': line.format(OTHER)}) == ['web/telemetry.js'], 'another key in telemetry.js is a finding (AND, not OR)'
print('PASS: .gitleaks.toml allows only the known token in web/telemetry.js (AND of path and value)')
