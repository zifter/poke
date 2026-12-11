"""SEO: per-language landing pages, /about, sitemap.xml, robots.txt, app metadata (no Chrome; behavior — test_promo.py).

- web/<code>/index.html, web/about.html and web/sitemap.xml are built by tools/build_landing.py from the current dictionaries;
- each landing page has: <html lang>, a title, a description (up to 170 characters), a self canonical, hreflang to all languages
  and x-default → /en/, Open Graph and Twitter with the language's image (the file exists), WebApplication in JSON-LD, static text
  without JS, the fan project disclaimer, links to all languages and the policy;
- /about is not indexed (noindex, follow) and leads to all landing pages;
- the sitemap is valid XML with all landing pages and alternates; robots.txt points to it and does not disallow landing pages;
- index.html: description, canonical, og; manifest: name, short_name, description, lang.

  python3 tools/test_landing.py
"""
from html.parser import HTMLParser
from pathlib import Path
import json, re, subprocess, sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
SITE = 'https://poke.zifter.dev'


class Page(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.lang, self.title, self.meta, self.links, self.anchors, self.ld = None, '', {}, [], [], []
        self._in, self._buf, self.text = None, '', []
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'html':
            self.lang = a.get('lang')
        elif tag == 'meta':
            key = a.get('name') or a.get('property')
            if key:
                self.meta.setdefault(key, []).append(a.get('content'))
        elif tag == 'link':
            self.links.append(a)
        elif tag == 'a':
            self.anchors.append(a)
        if tag in ('title',) or (tag == 'script' and a.get('type') == 'application/ld+json'):
            self._in, self._buf = tag, ''

    def handle_endtag(self, tag):
        if tag == self._in:
            if tag == 'title':
                self.title = self._buf.strip()
            else:
                self.ld.append(json.loads(self._buf))
            self._in = None

    def handle_data(self, data):
        if self._in:
            self._buf += data
        else:
            self.text.append(data)


def main():
    built = subprocess.run([sys.executable, str(ROOT / 'tools/build_landing.py'), '--check'], capture_output=True, text=True)
    assert built.returncode == 0, built.stderr or built.stdout
    langs = json.loads(subprocess.run(['node', '--input-type=module'], cwd=ROOT, text=True, check=True, capture_output=True,
                                      input="import { LANGS } from './web/langs.js'; console.log(JSON.stringify(LANGS));").stdout)
    assert 'en' in langs
    for code in langs:
        url = f'{SITE}/{code}/'
        p = Page((WEB / code / 'index.html').read_text())
        where = f'{code}/index.html'
        assert p.lang == code, where
        assert 20 <= len(p.title) <= 70, f'{where}: title of {len(p.title)} characters: {p.title!r}'
        desc = p.meta['description'][0]
        assert 50 <= len(desc) <= 170, f'{where}: description of {len(desc)} characters'
        canon = [link['href'] for link in p.links if link.get('rel') == 'canonical']
        assert canon == [url], (where, canon)
        alt = {link['hreflang']: link['href'] for link in p.links if link.get('rel') == 'alternate'}
        assert alt == {**{c: f'{SITE}/{c}/' for c in langs}, 'x-default': f'{SITE}/en/'}, (where, alt)
        for key in ('og:title', 'og:description', 'og:url', 'og:image', 'og:locale', 'twitter:card', 'twitter:image'):
            assert p.meta.get(key), f'{where}: no {key}'
        assert p.meta['og:url'] == [url] and p.meta['twitter:card'] == ['summary_large_image'], where
        image = p.meta['og:image'][0]
        assert image == f'{SITE}/og-{code}.jpg' and (WEB / f'og-{code}.jpg').stat().st_size > 10_000, (where, image)
        assert len(p.meta.get('og:locale:alternate', [])) == len(langs) - 1, where
        ld = p.ld[0]
        assert ld['@type'] == 'WebApplication' and ld['url'] == url and ld['inLanguage'] == code and ld['offers']['price'] == '0', ld
        text = ' '.join(' '.join(p.text).split())
        assert len(text) > 1500, f'{where}: too little static text ({len(text)})'
        assert 'Nintendo' in text and 'Pokémon' in text, f'{where}: no fan project disclaimer'
        assert 'data-t=' not in (WEB / code / 'index.html').read_text(), f'{where}: the text must be in HTML, not from JS'
        hrefs = {a.get('href') for a in p.anchors}
        assert {f'../{c}/' for c in langs} <= hrefs and '../privacy.html' in hrefs, (where, hrefs)
        assert 'rights/' in hrefs, f'{where}: no "For rights holders" link'
        # "For rights holders": a fan project, no affiliation with the rights holders, image sources as in web/sw.js, an address for requests.
        rp = Page((WEB / code / 'rights' / 'index.html').read_text())
        rwhere = f'{code}/rights/index.html'
        assert rp.lang == code and 10 <= len(rp.title) <= 70, (rwhere, rp.title)
        assert [link['href'] for link in rp.links if link.get('rel') == 'canonical'] == [f'{SITE}/{code}/rights/'], rwhere
        ralt = {link['hreflang']: link['href'] for link in rp.links if link.get('rel') == 'alternate'}
        assert ralt == {**{c: f'{SITE}/{c}/rights/' for c in langs}, 'x-default': f'{SITE}/en/rights/'}, (rwhere, ralt)
        rtext = ' '.join(' '.join(rp.text).split())
        for word in ('Nintendo', 'The Pokémon Company', 'Creatures', 'GAME FREAK', 'rights@zifter.dev', 'pokemontcg.io', 'TCGdex', 'TCGplayer', 'Cardmarket'):
            assert word in rtext, f'{rwhere}: no {word!r}'
        for host in re.search(r"IMAGE_HOSTS = \[([^\]]+)\]", (WEB / 'sw.js').read_text()).group(1).replace("'", '').split(', '):
            assert host.split('.')[-2] in rtext.lower(), f'{rwhere}: the image source {host} is not named'
        assert 'mailto:rights@zifter.dev' in {a.get('href') for a in rp.anchors}, rwhere
    about = Page((WEB / 'about.html').read_text())
    assert about.meta['robots'] == ['noindex, follow'], about.meta
    assert {a['href'] for a in about.anchors} == {f'./{c}/' for c in langs}

    ns = {'s': 'http://www.sitemaps.org/schemas/sitemap/0.9', 'x': 'http://www.w3.org/1999/xhtml'}
    tree = ET.parse(WEB / 'sitemap.xml').getroot()
    locs = [u.find('s:loc', ns).text for u in tree.findall('s:url', ns)]
    assert locs == [f'{SITE}/{c}/' for c in langs] + [f'{SITE}/{c}/rights/' for c in langs] + [f'{SITE}/privacy.html'], locs
    for u in tree.findall('s:url', ns)[:2 * len(langs)]:
        assert len(u.findall('x:link', ns)) == len(langs) + 1
    robots = (WEB / 'robots.txt').read_text()
    assert f'Sitemap: {SITE}/sitemap.xml' in robots and not re.search(r'^Disallow: /(?:[a-z]{2}/)?$', robots, re.M), robots

    index = Page((WEB / 'index.html').read_text())
    assert index.meta.get('description') and index.meta.get('og:image'), 'index.html: no description or og:image'
    assert [link['href'] for link in index.links if link.get('rel') == 'canonical'] == [f'{SITE}/']
    manifest = json.loads((WEB / 'manifest.webmanifest').read_text())
    assert manifest['name'] and manifest['short_name'] and len(manifest.get('description', '')) > 30 and manifest.get('lang'), manifest
    print(f'PASS: landing pages {", ".join(langs)} — built from the dictionaries, title/description/canonical/hreflang/x-default, '
          'Open Graph and Twitter with the language\'s image, JSON-LD WebApplication, static text and the disclaimer; '
          '/about noindex; sitemap with alternates; robots; index.html and manifest')


if __name__ == '__main__':
    main()
