"""Optional offline speech assets for paired browser clients."""
from hashlib import sha256
from pathlib import Path
import re
import tarfile
from tempfile import TemporaryDirectory
import urllib.request
import zipfile

MODELS = {
    'en': ('vosk-model-small-en-us-0.15', '30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498'),
    'ru': ('vosk-model-small-ru-0.22', '961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4'),
    'uk': ('vosk-model-small-uk-v3-nano', 'd6b50be0a2d20f891720f3a83c98290bb2d396fd666142dbf716e8ad302f8233'),
}
ENGINE = '29504515526e974f4cb053cf08811c4de5fb2a74007c0a5a957db50eaa8d5d0c'
LIBRARY = 'https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js'
_INTENT = re.compile(
    r'why|to|add|loss|heat|target|pit|range|finish|position|best|last|delta|fuel|clarify|'
    r'pace|compare|forecast|enough|trend|fuelrate|whyLoss|helpHere|repeat|result|endTask|'
    r'potential|ideal|nextBrake|nextGear|nextGas|nextTurn|wear|tyreLife|paceWhy|strategy|summary|earlier|later|quietLap|'
    r'pedals|restore|quieter|louder|important|all|speed|stable|(?:train|entry|time|gap|reason)(?:[1-9][0-9]?)?'
)


def queue_intent(clients, sender, code, sid, now):
    # A single replaceable slot on the current relay connection. No transcripts.
    if not sid or not _INTENT.fullmatch(code) or now < getattr(sender, 'next_intent', 0):
        return
    for receiver in clients:
        if getattr(receiver, 'is_relay', False):
            receiver.intent = (code, sid, now + .8, sender)
            sender.next_intent = now + .6
            return


def take_intent(receiver, clients, sid, now):
    pending = getattr(receiver, 'intent', None)
    if pending:
        receiver.intent = None
        code, session, expires, sender = pending
        if sid == session and now < expires and sender in clients:
            return code


def ready(data, lang):
    base = data / 'wake'
    return lang in MODELS and (base/'vosk.js').is_file() and (base/(lang+'.tar.gz')).is_file()


def download(url, path, expected, interrupted):
    digest = sha256()
    with urllib.request.urlopen(url, timeout=25) as response, path.open('wb') as output:
        while chunk := response.read(131072):
            if interrupted():
                raise InterruptedError()
            if output.tell()+len(chunk) > 96*1024*1024:
                raise ValueError('Unexpected size')
            output.write(chunk)
            digest.update(chunk)
    if digest.hexdigest() != expected:
        raise ValueError('Bad asset digest')


def install(data, lang, interrupted):
    name, checksum = MODELS[lang]
    dest = data / 'wake'
    dest.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=dest) as temp:
        out = Path(temp)
        library = out / 'vosk.js'
        download(LIBRARY, library, ENGINE, interrupted)
        archive = out / 'model.zip'
        download('https://alphacephei.com/vosk/models/'+name+'.zip', archive, checksum, interrupted)
        bundle = out / (lang+'.tar.gz')
        with zipfile.ZipFile(archive) as z, tarfile.open(bundle, 'w:gz', compresslevel=1) as tar:
            for entry in sorted(z.namelist()):
                if interrupted():
                    raise InterruptedError()
                if not entry.startswith(name+'/') or '..' in entry or '\\' in entry:
                    raise ValueError('Bad model archive')
                info = tarfile.TarInfo('model/'+entry.split('/',1)[1])
                if entry.endswith('/'):
                    info.type, info.mode = tarfile.DIRTYPE, 0o755
                    tar.addfile(info)
                else:
                    info.size = z.getinfo(entry).file_size
                    with z.open(entry) as stream:
                        tar.addfile(info, stream)
        if interrupted():
            raise InterruptedError()
        library.replace(dest/library.name)
        bundle.replace(dest/bundle.name)
