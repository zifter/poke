"""Закреплённые версии цепочки поставки: обновление зависимости не меняет исполняемый код без PR.

Проверяет: сторонние GitHub Actions — полным SHA коммита; хуки pre-commit (кроме local) — полным SHA; зависимости
Python — точными версиями (==); Wrangler и clasp — точной версией, одной и той же в Makefile и tools/*.py; нигде нет
плавающих `wrangler@4` и `pip install pillow numpy` без версий.
"""
import pathlib, re, subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
SHA = re.compile(r'^[0-9a-f]{40}$')

for wf in (ROOT / '.github/workflows').glob('*.y*ml'):
    for ref in re.findall(r'uses:\s*([^\s#]+)', wf.read_text()):
        if ref.startswith('./'):
            continue
        assert '@' in ref and SHA.match(ref.split('@', 1)[1]), f'{wf.name}: {ref} не закреплён SHA'

config = (ROOT / '.pre-commit-config.yaml').read_text()
for repo, rev in re.findall(r'- repo:\s*(\S+)\n\s*rev:\s*(\S+)', config):
    assert SHA.match(rev), f'{repo}: rev {rev} не SHA'

reqs = [line for line in (ROOT / 'tools/requirements.txt').read_text().splitlines() if line and not line.startswith('#')]
assert reqs and all(re.match(r'^[A-Za-z0-9_.-]+==[0-9][\w.]*$', line) for line in reqs), reqs

make = (ROOT / 'Makefile').read_text()
version = re.search(r'^WRANGLER_VERSION := (\d+\.\d+\.\d+)$', make, re.M).group(1)
assert re.search(r'^CLASP := npx -y @google/clasp@\d+\.\d+\.\d+$', make, re.M)
tracked = subprocess.run(['git', 'ls-files'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
for name in tracked:
    if name.startswith(('openspec/', 'tools/test_pins.py')) or not name.endswith(('.py', '.md', 'Makefile', '.yml', '.yaml', '.sh')):
        continue
    text = (ROOT / name).read_text(errors='ignore')
    for pinned in re.findall(r'wrangler@([\w.]+)', text):
        assert pinned == version or name == 'Makefile', f'{name}: wrangler@{pinned}, а в Makefile {version}'
    assert not re.search(r'pip install (?:--\S+ )*pillow numpy', text), f'{name}: pip без версий'
print(f'PASS: Actions и хуки pre-commit — SHA; Python — точные версии; Wrangler {version} везде один')
