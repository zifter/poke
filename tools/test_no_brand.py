"""The app interface has no explicit brand name: the "Dex" tab instead of the brand dex name, a neutral promo line
and manifest description, the "Poke" sheet menu. Landing pages (about.*), the rights page (rights.*) and card-game
terms (Pokémon ex, Pokémon Tool, Poké Ball, the "Pokémon" card category) stay as they are."""
import re

from test_upgrade import ROOT

WEB = ROOT / 'web'
DEX_BRAND = re.compile(r'Pok[eé]dex|Pokédeks|Покедекс')  # cyrillic-ok: the Russian brand spelling
LANDING = ('about.', 'rights.')
# Strings in the interface that describe the app itself (not card-game terms).
SELF_DESCRIPTION = ('promo.line', 'promo.missingText', 'lookup.hint')

for path in sorted((WEB / 'i18n').glob('*.js')):
    src = path.read_text()
    entries = re.findall(r"^  '([\w.-]+)': ('(?:[^'\\]|\\.)*'|\{.*\}),?$", src, re.M)
    assert len(entries) > 500, (path.name, len(entries))
    for key, value in entries:
        if key.startswith(LANDING):
            continue
        assert not DEX_BRAND.search(value), f'{path.name}: {key} names the brand dex: {value}'
        if key in SELF_DESCRIPTION:
            assert 'Pokémon' not in value, f'{path.name}: {key} names the brand: {value}'
    assert re.search(r"^  'nav\.dex': '(Dex|Декс)',$", src, re.M), f'{path.name}: nav.dex'  # cyrillic-ok: Russian UI

manifest = (WEB / 'manifest.webmanifest').read_text()
assert 'Pokémon' not in manifest and 'Pokédex' not in manifest, 'manifest.webmanifest names the brand'

code = (ROOT / 'src' / 'Code.js').read_text()
assert "createMenu('Poke')" in code and "createMenu('Pokédex')" not in code, 'the sheet menu is "Poke"'
assert 'menu Poke →' in (WEB / 'i18n' / 'en.js').read_text(), 'settings.tokenHint names the sheet menu'

print('PASS: no brand name in the app interface — Dex tab, neutral promo and manifest, the "Poke" sheet menu')
