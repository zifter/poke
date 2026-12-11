"""Static per-language landing pages and sitemap.xml from the interface dictionaries.

  python3 tools/build_landing.py          # writes web/<code>/index.html and web/<code>/rights/index.html for each language in web/langs.js,
                                          # web/about.html and web/sitemap.xml
  python3 tools/build_landing.py --check  # only checks that the files in the repository are built from the current dictionaries

Texts are the about.* keys from web/i18n/<code>.js; the whole page is static (a search engine sees the text without JS).
Each has: <html lang>, title, description, canonical, hreflang to all languages and x-default → /en/, Open Graph
and Twitter with the language's image (og-<code>.jpg, tools/make_og.py), WebApplication structured data,
the fan project disclaimer. Behavior (the order of install instructions, "open in browser", language choice) — web/landing.js.
A new language: a line in web/langs.js and a dictionary — then this script and tools/make_og.py.
"""
from html import escape
from pathlib import Path
import json, re, subprocess, sys

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
SITE = 'https://poke.zifter.dev'
REPO = 'https://github.com/zifter/poke'
# A link to the author's other project; utm_content is the link placement (about, settings). Nothing is loaded from that site.
CROSS_PROMO = ('https://youonacard.com/trading-card-of-me/?utm_source=poke.zifter.dev&utm_medium=referral'
               '&utm_campaign=cross_promo&utm_content=')
ICON_V = '18'


def theme_head(prefix):
    """Theme (web/theme.css): color-scheme, theme-color for light and dark, the inline theme choice script before the first
    render — the same as in web/index.html (its hash is in the CSP in web/_headers)."""
    boot = re.search(r'<script data-theme-boot>.*?</script>', (WEB / 'index.html').read_text()).group(0)
    return ('<meta name="color-scheme" content="light dark">\n'
            '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">\n'
            '<meta name="theme-color" content="#1b1e21" media="(prefers-color-scheme: dark)">\n'
            f'{boot}\n<link rel="stylesheet" href="{prefix}theme.css">')


def load():
    """Languages, locales and dictionaries (all languages) via Node — the same code as in the browser."""
    out = subprocess.run(['node', '--input-type=module'], cwd=ROOT, text=True, check=True, capture_output=True, input=r'''
import { LANG_INFO } from './web/langs.js';
import { DICTS, loadLang } from './web/i18n.js';
for (const code of Object.keys(LANG_INFO)) if (!await loadLang(code)) throw Error('no dictionary ' + code);
console.log(JSON.stringify({ info: LANG_INFO, dicts: DICTS }));
''').stdout
    data = json.loads(out)
    return data['info'], data['dicts']


def url(code):
    return f'{SITE}/{code}/'


def og_locale(info, code):
    return info[code]['locale'].replace('-', '_')


def page(code, info, d):
    e = lambda key: escape(d[key])                      # noqa: E731
    langs = list(info)
    alternates = '\n'.join(f'<link rel="alternate" hreflang="{c}" href="{url(c)}">' for c in langs)
    alternates += f'\n<link rel="alternate" hreflang="x-default" href="{url("en")}">'
    og_alt = '\n'.join(f'<meta property="og:locale:alternate" content="{og_locale(info, c)}">' for c in langs if c != code)
    ld = {
        '@context': 'https://schema.org', '@type': 'WebApplication', 'name': 'Poke Collection', 'url': url(code),
        'description': d['about.desc'], 'inLanguage': code, 'applicationCategory': 'UtilitiesApplication',
        'operatingSystem': 'Web, Android, iOS', 'browserRequirements': 'Requires JavaScript and a modern browser',
        'isAccessibleForFree': True, 'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'EUR'},
        'image': f'{SITE}/og-{code}.jpg', 'availableLanguage': langs,
    }
    ld_json = json.dumps(ld, ensure_ascii=False, indent=1).replace('</', '<\\/')
    current = ' aria-current="page"'
    link = lambda c: f'<a href="../{c}/" hreflang="{c}" lang="{c}" data-lang="{c}"{current if c == code else ""}>{escape(info[c]["name"])}</a>'  # noqa: E731
    menu = '\n'.join(f'      <li>{link(c)}</li>' for c in langs)
    foot_langs = ' · '.join(link(c) for c in langs)
    steps = lambda ids: ''.join(f'<li>{e(k)}</li>' for k in ids)  # noqa: E731
    faq = '\n'.join(f'      <dt>{e(f"about.q{i}")}</dt><dd>{e(f"about.a{i}")}</dd>' for i in range(1, 7))
    return f'''<!doctype html>
<!-- Built by tools/build_landing.py from web/i18n/{code}.js — do not edit by hand. -->
<html lang="{code}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{e('about.title')}</title>
<meta name="description" content="{e('about.desc')}">
<link rel="canonical" href="{url(code)}">
{alternates}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Poke Collection">
<meta property="og:title" content="{e('about.title')}">
<meta property="og:description" content="{e('about.desc')}">
<meta property="og:url" content="{url(code)}">
<meta property="og:image" content="{SITE}/og-{code}.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{e('about.h1')}">
<meta property="og:locale" content="{og_locale(info, code)}">
{og_alt}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{e('about.title')}">
<meta name="twitter:description" content="{e('about.desc')}">
<meta name="twitter:image" content="{SITE}/og-{code}.jpg">
{theme_head('../')}
<!-- No manifest: otherwise Safari/Chrome would install this very page. Install from the app (../?install=1). -->
<link rel="apple-touch-icon" href="../icon-180.png?v={ICON_V}">
<link rel="icon" href="../icon-192.png?v={ICON_V}">
<link rel="stylesheet" href="../promo.css">
<script type="application/ld+json">
{ld_json}
</script>
</head>
<body class="about">
<header class="about-top">
  <a class="brand" href="../?lang={code}"><img src="../icon-192.png?v={ICON_V}" alt="" width="28" height="28">Poke Collection</a>
  <details class="lang-menu">
    <summary><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/></svg><span class="sr">{e('about.langNav')}: </span>{escape(info[code]['name'])}</summary>
    <ul>
{menu}
    </ul>
  </details>
</header>
<main>
  <p class="inapp" id="inApp" hidden><span>{e('about.inApp')}</span>
    <button type="button" class="btn" id="copyLink" data-copied="{e('about.copied')}">{e('about.copyLink')}</button></p>

  <section class="hero">
    <div class="hero-text">
      <p class="kicker">{e('about.kicker')}</p>
      <h1>{e('about.h1')}</h1>
      <p class="lead">{e('about.lead')}</p>
      <div class="cta-row">
        <a class="btn primary" href="../?lang={code}" id="openBtn" data-lang="{code}" data-install-text="{e('about.openInstall')}">{e('about.open')}</a>
        <a class="text-link" href="#install" id="installLink">{e('about.installTitle')}</a>
      </div>
      <p class="note" id="installedNote" hidden>{e('about.installed')}</p>
    </div>
    <figure class="demo" aria-hidden="true">
      <div class="demo-search">MEW 199</div>
      <div class="demo-row">
        <img src="../img/images.pokemontcg.io/sv3pt5/199.png" alt="" width="63" height="88"
          onerror="this.onerror=null;this.src='https://images.pokemontcg.io/sv3pt5/199.png'">
        <div><strong>Charizard ex</strong><small>151 · MEW 199</small><span class="owned">{e('about.demoOwned')}</span></div>
        <div class="demo-price"><strong>≈ €314</strong><small>{e('about.demoSource')}</small></div>
      </div>
    </figure>
  </section>
  <p class="stats">{e('about.stats')}</p>

  <section>
    <h2>{e('about.whyTitle')}</h2>
    <div class="features">
      <article><h3>{e('about.w1t')}</h3><p>{e('about.w1')}</p></article>
      <article><h3>{e('about.w2t')}</h3><p>{e('about.w2')}</p></article>
      <article><h3>{e('about.w3t')}</h3><p>{e('about.w3')}</p></article>
    </div>
    <p class="more">{e('about.more')}</p>
  </section>

  <section id="install">
    <h2>{e('about.installTitle')}</h2>
    <p>{e('about.installLead')}</p>
    <div class="steps">
      <details id="stepsIos"><summary>{e('about.ios')}</summary>
        <ol>{steps(['about.ios1', 'about.ios2', 'about.ios3'])}</ol>
        <p class="aside">{e('about.iosChrome')}</p></details>
      <details id="stepsAndroid"><summary>{e('about.android')}</summary>
        <ol>{steps(['about.and1', 'about.and2', 'about.and3'])}</ol>
        <p class="aside">{e('about.andSamsung')}</p></details>
      <details id="stepsDesktop"><summary>{e('about.desktop')}</summary>
        <ol>{steps(['about.desk1'])}</ol></details>
    </div>
  </section>

  <section>
    <h2>{e('about.faqTitle')}</h2>
    <dl class="faq">
{faq}
    </dl>
  </section>
</main>
<footer>
  <p class="foot-links"><a href="../privacy.html">{e('about.privacy')}</a> · <a href="rights/">{e('rights.link')}</a> · <a href="{REPO}" rel="noopener">{e('about.source')}</a></p>
  <p class="foot-links"><a href="{escape(CROSS_PROMO + 'about')}" target="_blank" rel="noopener">{e('crossPromo.youOnACard')}</a></p>
  <nav class="foot-langs" aria-label="{e('about.langNav')}">{foot_langs}</nav>
  <p>{e('about.disclaimer')}</p>
</footer>
<script type="module" src="../landing.js"></script>
</body>
</html>
'''


RIGHTS_EMAIL = 'rights@zifter.dev'


def rights_url(code):
    return f'{SITE}/{code}/rights/'


def rights_page(code, info, d):
    """The "For rights holders" page: an unofficial fan project, image sources (the same hosts as in web/sw.js), removal requests."""
    e = lambda key: escape(d[key])                      # noqa: E731
    langs = list(info)
    alternates = '\n'.join(f'<link rel="alternate" hreflang="{c}" href="{rights_url(c)}">' for c in langs)
    alternates += f'\n<link rel="alternate" hreflang="x-default" href="{rights_url("en")}">'
    mail = f'<a href="mailto:{RIGHTS_EMAIL}">{RIGHTS_EMAIL}</a>'
    current = ' aria-current="page"'
    foot_langs = ' · '.join(f'<a href="../../{c}/rights/" hreflang="{c}" lang="{c}"{current if c == code else ""}>{escape(info[c]["name"])}</a>' for c in langs)
    return f'''<!doctype html>
<!-- Built by tools/build_landing.py from web/i18n/{code}.js — do not edit by hand. -->
<html lang="{code}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{e('rights.title')}</title>
<meta name="description" content="{e('rights.desc')}">
<link rel="canonical" href="{rights_url(code)}">
{alternates}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Poke Collection">
<meta property="og:title" content="{e('rights.title')}">
<meta property="og:description" content="{e('rights.desc')}">
<meta property="og:url" content="{rights_url(code)}">
{theme_head('../../')}
<link rel="icon" href="../../icon-192.png?v={ICON_V}">
<link rel="stylesheet" href="../../promo.css">
</head>
<body class="about">
<header class="about-top">
  <a class="brand" href="../"><img src="../../icon-192.png?v={ICON_V}" alt="" width="28" height="28">Poke Collection</a>
</header>
<main class="rights">
  <h1>{e('rights.h1')}</h1>
  <p class="lead">{e('rights.lead')}</p>
  <section>
    <h2>{e('rights.affTitle')}</h2>
    <p>{e('rights.affText')}</p>
  </section>
  <section>
    <h2>{e('rights.srcTitle')}</h2>
    <p>{e('rights.srcText')}</p>
  </section>
  <section>
    <h2>{e('rights.removeTitle')}</h2>
    <p>{e('rights.removeText').replace('{email}', mail)}</p>
    <p>{e('rights.promise')}</p>
  </section>
  <p><a class="btn primary" href="../../?lang={code}">{e('rights.back')}</a></p>
</main>
<footer>
  <p class="foot-links"><a href="../">{e('about.title')}</a> · <a href="../../privacy.html">{e('about.privacy')}</a> · <a href="{REPO}" rel="noopener">{e('about.source')}</a></p>
  <nav class="foot-langs" aria-label="{e('about.langNav')}">{foot_langs}</nav>
  <p>{e('about.disclaimer')}</p>
</footer>
</body>
</html>
'''


def sitemap(info):
    langs = list(info)
    alt = ''.join(f'\n    <xhtml:link rel="alternate" hreflang="{c}" href="{url(c)}"/>' for c in langs)
    alt += f'\n    <xhtml:link rel="alternate" hreflang="x-default" href="{url("en")}"/>'
    urls = ''.join(f'\n  <url>\n    <loc>{url(c)}</loc>{alt}\n  </url>' for c in langs)
    ralt = ''.join(f'\n    <xhtml:link rel="alternate" hreflang="{c}" href="{rights_url(c)}"/>' for c in langs)
    ralt += f'\n    <xhtml:link rel="alternate" hreflang="x-default" href="{rights_url("en")}"/>'
    urls += ''.join(f'\n  <url>\n    <loc>{rights_url(c)}</loc>{ralt}\n  </url>' for c in langs)
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<!-- Built by tools/build_landing.py — do not edit by hand. -->\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'
            f'{urls}\n  <url>\n    <loc>{SITE}/privacy.html</loc>\n  </url>\n</urlset>\n')


def about(info):
    """/about — a redirect to the language landing page (web/about.js); without JS — a list of languages."""
    items = '\n'.join(f'    <li><a href="./{c}/" hreflang="{c}" lang="{c}">{escape(info[c]["name"])}</a></li>' for c in info)
    return f'''<!doctype html>
<!-- Built by tools/build_landing.py — do not edit by hand. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Poke Collection — Pokémon TCG collection tracker</title>
<meta name="description" content="Free Pokémon TCG collection tracker: choose your language.">
<!-- Redirect to the language landing page (about.js); search engines index the landing pages /<code>/ themselves. -->
<meta name="robots" content="noindex, follow">
<link rel="icon" href="./icon-192.png?v={ICON_V}">
{theme_head('./')}
<link rel="stylesheet" href="./promo.css">
<script type="module" src="./about.js"></script>
</head>
<body class="about">
<main class="lang-pick">
  <h1>Poke Collection</h1>
  <ul>
{items}
  </ul>
</main>
</body>
</html>
'''


def outputs():
    info, dicts = load()
    files = {WEB / c / 'index.html': page(c, info, dicts[c]) for c in info}
    files.update({WEB / c / 'rights' / 'index.html': rights_page(c, info, dicts[c]) for c in info})
    files[WEB / 'about.html'] = about(info)
    files[WEB / 'sitemap.xml'] = sitemap(info)
    return files


def main():
    check = '--check' in sys.argv
    stale = []
    for path, text in outputs().items():
        if check:
            if not path.exists() or path.read_text() != text:
                stale.append(str(path.relative_to(ROOT)))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
            print(path.relative_to(ROOT))
    if stale:
        sys.exit('stale (run python3 tools/build_landing.py): ' + ', '.join(stale))


if __name__ == '__main__':
    main()
