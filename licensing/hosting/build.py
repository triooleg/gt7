from pathlib import Path
import ast, gzip, json, re, base64, subprocess, zipfile
d=Path(__file__).resolve().parent
src=d.parent
out=src.parent/'runtime'/'hostpack'
out.mkdir(parents=True,exist_ok=True)
strings=json.loads((src/'strings.json').read_text('utf8'))
pages={}
for key,fn in [('/','public'),('/discord','discord')]:
    for lang in ('uk','en'):
        page=re.sub(r'\{\{(\w+)\}\}',lambda m:strings[m[1]][lang],(src/(fn+'.html')).read_text('utf8'))
        assert '__NONCE__' in page and '{{' not in page
        pages[key+lang]=base64.b64encode(gzip.compress(page.encode(),mtime=0)).decode()
php=(d/'index.tpl').read_text('utf-8-sig').replace('__PAGES__','['+','.join(repr(k)+'=>'+repr(v) for k,v in pages.items())+']')
(out/'index.php').write_text(php,'utf8')
subprocess.run(['php','-l',str(out/'index.php')],check=True)
files=ast.literal_eval(re.search(r'if name not in (\{[^}]+\})', (src/'service.py').read_text('utf8'))[1])
assert 'traffic.js' in files
archive=out/'apex-public.zip'
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('.htaccess','DirectoryIndex index.php\nRewriteEngine On\nRewriteRule ^(?:discord|chat|healthz|v1/(?:check|windows|stats)|api/visit)$ index.php [L]\n')
    z.write(out/'index.php','index.php')
    z.write(src/'icon-192.png','icon-192.png')
    for f in sorted(files):
        assert re.fullmatch(r'[a-z0-9-]+\.(?:webp|png|jpg|wav|js)',f)
        z.write(src/'media'/f,'media/'+f)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    print(archive,archive.stat().st_size,len(z.namelist()))
