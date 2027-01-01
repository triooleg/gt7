from pathlib import Path
import ast, gzip, json, re, base64, subprocess, zipfile
d=Path(__file__).resolve().parent
src=d.parent
out=src.parent/'runtime'/'hostpack'
out.mkdir(parents=True,exist_ok=True)
import sys
sys.path.insert(0, str(src))
import site_search

strings=json.loads((src/'strings.json').read_text('utf8'))
for admin in (False,True):
    file='admin.php' if admin else 'index.php'
    templates=[('/','admin')] if admin else [('/','public'),('/discord','discord'),('/beta','beta')]
    pages={}
    for key,fn in templates:
        for lang in ('uk','en'):
            page=re.sub(r'\{\{(\w+)\}\}',lambda m:strings[m[1]][lang],(src/(fn+'.html')).read_text('utf8').replace('<!--PHOTO_VIEW-->',(src/'lightbox.html').read_text('utf8')))
            page=site_search.enrich(page,fn,lang)
            assert '__NONCE__' in page and '{{' not in page
            pages[key+lang]=base64.b64encode(gzip.compress(page.encode(),mtime=0)).decode()
    php=(d/'index.tpl').read_text('utf-8-sig').replace('__ADMIN__', 'true' if admin else 'false').replace('__PAGES__','['+','.join(repr(k)+'=>'+repr(v) for k,v in pages.items())+']')
    php=php.replace('__BETA__',(d/'Beta.php').read_text('utf8').removeprefix('<?php'))
    (out/file).write_text(php,'utf8')
    subprocess.run(['php','-l',str(out/file)],check=True)
files=ast.literal_eval(re.search(r'if name not in (\{[^}]+\})', (src/'service.py').read_text('utf8'))[1])
assert 'traffic.js' in files
archive=out/'apex-public.zip'
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('.htaccess','DirectoryIndex index.php\nRewriteEngine On\nRewriteRule ^(beta|discord)/$ /$1 [R=301,L]\nRewriteRule ^(?:beta|discord|chat|healthz|v1/(?:beta-install|check|windows|stats)|api/(?:visit|v1/beta))$ index.php [L]\n')
    z.writestr('sitemap.xml',site_search.sitemap())
    for asset in ('robots.txt','llms.txt'):
        z.write(src/asset,asset)
    z.write(out/'index.php','index.php')
    z.write(src/'icon-192.png','icon-192.png')
    for f in sorted(files):
        assert re.fullmatch(r'[a-z0-9-]+\.(?:webp|png|jpg|wav|js)',f)
        z.write(src/'media'/f,'media/'+f)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    print(archive,archive.stat().st_size,len(z.namelist()))

with zipfile.ZipFile(out/'apex-admin.zip','w',zipfile.ZIP_DEFLATED) as z:
    z.write(out/'admin.php','index.php')
    z.write(d/'admin.htaccess','.htaccess')
with zipfile.ZipFile(out/'apex-private.zip','w',zipfile.ZIP_DEFLATED) as z:
    for name in ('api.php','Auth.php','Traffic.php','Licenses.php'):
        subprocess.run(['php','-l',str(d/name)],check=True)
        z.write(d/name,name)
