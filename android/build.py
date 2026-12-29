"""Build a signed Android beta with JDK 17 and Android SDK 35, no system Gradle needed."""
from pathlib import Path
import os, subprocess, sys, secrets, shutil, hashlib, zipfile

root = Path(__file__).resolve().parent.parent
sdk = Path(os.environ.get('APEX_ANDROID_SDK', root / 'runtime/android'))
src = root / 'android/app/src/main'
out = sdk / 'out'
tools = sdk / 'build'
java = sdk / 'jdk/bin'
platform = sdk / 'platform/android.jar'
bc = sdk / 'bc.jar'
assert hashlib.sha256(bc.read_bytes()).hexdigest() == 'e8ad209f8c58d291a37ca9750e9e9fac60596956c983e49dd8282381dd8b3249'
os.environ['JAVA_HOME'] = str(sdk / 'jdk')
os.environ['PATH'] = str(java) + os.pathsep + os.environ['PATH']
out.mkdir(exist_ok=True)
def run(*args):
    subprocess.run(list(map(str,args)),cwd=out,check=True)

classes = out/'classes'
classes.mkdir(exist_ok=True)
res = out/'res/drawable-nodpi'
res.mkdir(parents=True,exist_ok=True)
shutil.copyfile(root/'web/icon-192.png',res/'apex.png')
run('javac','--release','8','-encoding','UTF-8','-cp',str(platform)+os.pathsep+str(bc),'-d',classes,*sorted(src.rglob('*.java')))
run('jar','cf','app.jar','-C',classes,'.')
raw = out/'res/raw'
raw.mkdir(exist_ok=True)
for lang in ('uk','en','ru'):
    for cue in ('test','brake','gas','full','learn'):
        file = sdk/'prompts'/(lang+'_'+cue+'.wav')
        shutil.copyfile(file,raw/file.name)
run(tools/'aapt2.exe','compile','--dir',out/'res','-o','resources.zip')
run(tools/'aapt2.exe','link','-I',platform,'--manifest',src/'AndroidManifest.xml','-o','base.apk','resources.zip')
(out/'keep.pro').write_text('-keep class com.apexradio.gt7.** { *; }\n-dontwarn **\n-dontobfuscate\n',encoding='ascii')
run('java','-Xmx2g','-cp',tools/'lib/d8.jar','com.android.tools.r8.R8','--release','--min-api','26',
    '--lib',platform,'--pg-conf','keep.pro','--output','dex.zip','app.jar',bc)
with zipfile.ZipFile(out/'base.apk','a') as apk, zipfile.ZipFile(out/'dex.zip') as dex:
    notice = (root/'android/NOTICE.txt').read_bytes()
    notice += b"\n" + subprocess.check_output(['java','-cp',str(bc),'org.bouncycastle.LICENSE'])
    apk.writestr('assets/NOTICE.txt',notice)
    apk.writestr('assets/LICENSE', (root/'LICENSE').read_bytes())
    for name in dex.namelist():
        if name.endswith('.dex'):
            apk.writestr(name,dex.read(name))
run(tools/'zipalign.exe','-f','4','base.apk','aligned.apk')
home = Path.home()/'.apex-radio-signing'
home.mkdir(exist_ok=True)
key = home/'android.p12'
password = home/'android.pass'
if not key.exists():
    if not password.exists():
        with password.open('x',encoding='ascii') as f:
            f.write(secrets.token_urlsafe(32))
    run('keytool','-genkeypair','-keystore',key,'-storepass:file',password,'-keyalg','RSA','-keysize','3072',
        '-validity','10000','-alias','apex','-dname','CN=Apex Radio Android')
signer = tools/'lib/apksigner.jar'
run('java','-jar',signer,'sign','--ks',key,'--ks-pass','file:'+str(password),'--out','ApexRadio.apk','aligned.apk')
run('java','-jar',signer,'verify','--verbose','ApexRadio.apk')
print(hashlib.sha256((out/'ApexRadio.apk').read_bytes()).hexdigest())
