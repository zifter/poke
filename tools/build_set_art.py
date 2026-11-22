"""Обновляет ссылки на оформление сетов из исходных каталогов (не данные коллекции).
SSL_CERT_FILE=/etc/ssl/cert.pem python3 tools/build_set_art.py
"""
import json
from pathlib import Path
from urllib.request import urlopen

SOURCE = 'https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/sets/en.json'
OUT = Path(__file__).resolve().parents[1] / 'web/set-art.js'


def main():
    rows = json.load(urlopen(SOURCE, timeout=30))
    artwork = {s['id']: s['images']['logo'] for s in rows if s.get('images', {}).get('logo')}
    assert len(artwork) > 100, 'Неполный исходный каталог; файл не изменён'
    OUT.write_text('// Оформление сетов; источник: ' + SOURCE + '\n'
                   '// Картинки кэшируются service worker после первого просмотра.\n'
                   'export const SET_ART = ' + json.dumps(artwork, ensure_ascii=False, indent=2) + ';\n')
    print(f'Логотипы: {len(artwork)}')


if __name__ == '__main__':
    main()
