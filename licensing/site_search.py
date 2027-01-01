"""Shared public metadata for the hosted PHP build and aiohttp."""
from html import escape, unescape
import json
import re

BASE = 'https://ap-radio.yoleotard.com'
PATHS = {'public': '/', 'discord': '/discord', 'beta': '/beta'}
LANGS = {'uk': 'uk_UA', 'en': 'en_US'}
GUIDE = {
    'uk': 'Як підключити Apex Radio до Discord на PS5 для Gran Turismo 7. Створи бота, налаштуй голосовий канал і перевір звук з Android, Windows або Linux.',
    'en': 'Hear Apex Radio in Discord on PS5 while playing Gran Turismo 7. Create a bot, set up a voice channel and test audio from Android, Windows or Linux.',
}


def enrich(page, name, lang):
    if name == 'admin':
        return page.replace('<head>', '<head><meta name="robots" content="noindex,nofollow">', 1)
    path = BASE + PATHS[name]
    url = path + '?lang=' + lang
    title = unescape(re.search('<title>(.*?)</title>', page)[1])
    image = BASE + '/media/' + ('discord-ps5.jpg' if name == 'discord' else 'seaside.jpg')
    tags = [f'<link rel="canonical" href="{url}">',
            '<meta name="robots" content="index,follow,max-image-preview:large">']
    if name == 'discord':
        desc = GUIDE[lang]
        tags.append(f'<meta name="description" content="{escape(desc)}">')
    else:
        desc = unescape(re.search(r'<meta name="description" content="([^"]+)"', page)[1])
    for locale in LANGS:
        tags.append(f'<link rel="alternate" hreflang="{locale}" href="{path}?lang={locale}">')
    tags.append(f'<link rel="alternate" hreflang="x-default" href="{path}">')
    for key, val in {'title': title, 'description': desc, 'type': 'website', 'url': url,
                     'site_name': 'Apex Radio', 'image': image, 'locale': LANGS[lang]}.items():
        tags.append(f'<meta property="og:{key}" content="{escape(val)}">')
    tags.append('<meta name="twitter:card" content="summary_large_image">')
    site = BASE + '/#website'
    app = BASE + '/?lang=' + lang + '#app'
    item = {'@type': 'WebPage', '@id': url, 'url': url, 'inLanguage': lang,
            'name': title, 'description': desc, 'image': image, 'isPartOf': {'@id': site},
            'about': {'@id': app}}
    graph = [{'@type': 'WebSite', '@id': site, 'url': BASE + '/', 'name': 'Apex Radio',
              'inLanguage': list(LANGS)}, item]
    if name == 'public':
        graph.append({'@type': 'SoftwareApplication', '@id': app, 'name': 'Apex Radio',
                      'description': desc, 'url': url, 'applicationCategory': 'SportsApplication',
                      'operatingSystem': ['Android', 'Windows', 'Linux'],
                      'sameAs': ['https://github.com/triooleg/gt7', 'https://t.me/ApexRadioGT7'],
                      'screenshot': BASE + '/media/tour-track' + ('-en' if lang == 'en' else '') + '.png'})
    data = json.dumps({'@context': 'https://schema.org', '@graph': graph}, ensure_ascii=False).replace('<', r'\u003c')
    tags.append(f'<script nonce="__NONCE__" type="application/ld+json">{data}</script>')
    return page.replace('</head>', '\n'.join(tags) + '\n</head>', 1)


def sitemap():
    urls = [f'<url><loc>{BASE}{path}?lang={lang}</loc></url>'
            for path in PATHS.values() for lang in LANGS]
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + '\n'.join(urls) + '\n</urlset>\n'
