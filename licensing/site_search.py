"""Shared public metadata for the hosted PHP build and aiohttp."""
from html import escape, unescape
import json
import re
from pathlib import Path

BASE = 'https://ap-radio.yoleotard.com'
ROOT = Path(__file__).resolve().parent
# Card label, dashboard illustration, and hero artwork.
GUIDES = {
    'android': ('Android', 'Android', 'tour-driver', 'platform-android.webp'),
    'windows': ('Windows', 'Windows', 'windows', 'platform-windows.webp'),
    'telemetry': ('Телеметрія', 'Telemetry', 'tour-driver', 'track-900.webp'),
    'voice-coach': ('Голосовий тренер', 'Voice coach', 'tour-track', 'pro.webp'),
    'lap-analysis': ('Аналіз кола', 'Lap analysis', 'tour-review', 'coach-line.webp'),
}
PATHS = {'public': '/', 'discord': '/discord', 'beta': '/beta', **{k: '/' + k for k in GUIDES}}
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
    if name in GUIDES:
        image = BASE + '/media/' + GUIDES[name][3]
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
    if name in GUIDES:
        item['breadcrumb'] = {'@type': 'BreadcrumbList', 'itemListElement': [
            {'@type': 'ListItem', 'position': 1, 'name': 'Apex Radio', 'item': BASE + '/?lang=' + lang},
            {'@type': 'ListItem', 'position': 2, 'name': title, 'item': url}]}
        item['mainEntity'] = {'@type': 'TechArticle', 'headline': unescape(re.search('<h1>(.*?)</h1>', page)[1]),
                              'description': desc, 'inLanguage': lang, 'image': image, 'url': url,
                              'about': {'@id': app}, 'author': {'@type': 'Organization', 'name': 'Apex Radio', 'url': BASE + '/'}}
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


def render(name, lang, strings):
    """Render both deployment targets from the same localised source."""
    def local(key):
        return strings[key][lang]

    def dual(uk, en):
        return uk if lang == 'uk' else en

    if name in GUIDES:
        template = (ROOT / 'guide.html').read_text('utf8')
        home = (ROOT / 'public.html').read_text('utf8')
        consent = re.search(r'<label class="trafficChoice">.*?traffic\.js[^>]*></script>', home, re.S)[0]
        css = '\n'.join(line for line in home.splitlines() if line.startswith(('.trafficChoice', '#gaNotice')))
        template = template.replace('<!--CONSENT_CSS-->', css).replace('<!--CONSENT-->', consent)
        info = json.loads((ROOT / 'guides' / (name + '.json')).read_text('utf8'))[lang]
        uk, en, shot, image = GUIDES[name]
        ext = {'windows': 'exe', 'android': 'apk'}.get(name)
        if ext:
            dest = re.search(r'href="(https://ap-radio\.yoleotard\.com/ApexRadio[^"]+\.' + ext + ')"', home)[1]
        else:
            dest = '/?lang=' + lang + ('#platforms' if name == 'voice-coach' else '#remote-tour')
        parts = {k: escape(v) for k, v in info.items() if isinstance(v, str)}
        parts.update(
            short=dual(uk, en), all=dual('Посібники', 'Guides'),
            readme=dual('README.md', 'README.en.md'),
            displayWidth='414' if name == 'windows' else '219',
            mobileWidth='358' if name == 'windows' else '189',
            preview='' if name == 'windows' else ' srcset="/media/' + shot.replace('tour-', 'preview-') + local('imageSuffix') + '.webp"',
            backdrop=image, shot=shot + local('imageSuffix') + '.png',
            width='522' if name == 'windows' else '780', height='597' if name == 'windows' else '1688',
            dest=dest, arrow='↓' if ext else '↗',
            checksum=f'<a href="{dest}.sha256">SHA-256</a>' if ext else '',
            stepsTitle=dual('Три кроки до старту', 'Three steps to get started') if ext else dual('Як це працює', 'How it works'),
            steps=''.join(f'<li><h3>{escape(h)}</h3><p>{escape(t)}</p></li>' for h,t in info['steps']),
            tipTitle=dual('Порада перед стартом', 'Before you drive') if ext else dual('Приклад на трасі', 'On the track'),
            faqTitle=dual('Запитання пілотів', 'Driver questions'),
            faq=''.join(f'<details><summary>{escape(q)}</summary><p>{escape(a)}</p></details>' for q,a in info['faq']),
            relatedTitle=dual('Інші посібники', 'More guides'),
            related=''.join(f'<a href="/{key}?lang={lang}">{dual(*values[:2])}<span aria-hidden="true">↗</span></a>'
                            for key,values in GUIDES.items() if key != name))
    else:
        template = (ROOT / (name + '.html')).read_text('utf8')
        parts = {}
    if '<!--PHOTO_VIEW-->' in template:
        template = template.replace('<!--PHOTO_VIEW-->', (ROOT / 'lightbox.html').read_text('utf8'))
    page = re.sub(r'\{\{(\w+)\}\}', lambda m: parts[m[1]] if m[1] in parts else local(m[1]), template)
    return enrich(page, name, lang)
