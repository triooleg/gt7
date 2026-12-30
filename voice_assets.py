"""Optional offline speech assets for paired browser clients."""
from hashlib import sha256
from pathlib import Path
import platform
import re
import shutil
import tarfile
from tempfile import TemporaryDirectory
from time import perf_counter
import urllib.request
import zipfile
import zlib

MODELS = {
    'en': ('vosk-model-small-en-us-0.15', '30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498'),
    'ru': ('vosk-model-small-ru-0.22', '961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4'),
    'uk': ('vosk-model-small-uk-v3-nano', 'd6b50be0a2d20f891720f3a83c98290bb2d396fd666142dbf716e8ad302f8233'),
}
ENGINE = '29504515526e974f4cb053cf08811c4de5fb2a74007c0a5a957db50eaa8d5d0c'
LIBRARY = 'https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js'
SIZES = {'uk': 77622640, 'ru': 46236750, 'en': 41205931}
LIBRARY_BYTES = 5804767
MB = 1024**2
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


def _memory(device):
    if device == 'Windows':
        import ctypes
        class Memory(ctypes.Structure):
            _fields_ = [('length', ctypes.c_uint32), ('load', ctypes.c_uint32),
                        ('total', ctypes.c_uint64), ('free', ctypes.c_uint64),
                        ('other', ctypes.c_uint64 * 5)]
        info = Memory(ctypes.sizeof(Memory))
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(info)):
            raise OSError('Memory unavailable')
        return info.total // MB, info.free // MB
    fields = dict(line.split(':', 1) for line in Path('/proc/meminfo').read_text().splitlines())
    total, free = (int(fields[k].split()[0]) * 1024 for k in ('MemTotal', 'MemAvailable'))
    # In a container /proc/meminfo can reflect the host's memory.
    base = Path('/sys/fs/cgroup')
    for limit, usage in [('memory.max','memory.current'),
                         ('memory/memory.limit_in_bytes','memory/memory.usage_in_bytes')]:
        try:
            cap = int((base / limit).read_text())
            used = int((base / usage).read_text())
        except (OSError, ValueError):
            continue
        total, free = min(total, cap), min(free, max(0, cap - used))
        break
    return total // MB, free // MB


def _benchmark(interrupted):
    # Same compression level as browser bundle preparation. No microphone, network or ML inference.
    buf = bytes(range(256)) * 512
    start = perf_counter()
    for _ in range(16):
        if interrupted():
            return 0
        zlib.compress(buf, 1)
    return max(1, round((perf_counter() - start) * 1000))


def _archive(dest, lang):
    return dest / (MODELS[lang][0] + '.zip.part')


def profile(data, lang, interrupted):
    """Server preparation limits only. Recognition runs in the paired browser."""
    device = platform.system()
    if device not in ('Windows','Linux'):
        device = 'Server'
    dest = data / 'wake'
    installed = ready(data, lang)
    size = SIZES[lang]
    total = free = disk = elapsed = 0
    tier = 'lite'
    reason = 'ok'
    remaining = 0 if installed else size
    try:
        partial = _archive(dest, lang)
        if not installed:
            if partial.is_file() and not partial.is_symlink():
                count = partial.stat().st_size
                if count <= size:
                    remaining -= count
            if not (dest/'vosk.js').is_file():
                remaining += LIBRARY_BYTES
        total, free = _memory(device)
        disk = shutil.disk_usage(dest if dest.is_dir() else data).free // MB
        if interrupted():
            reason = 'busy'
        elif free < 128:
            reason = 'memory'
        elif not installed and disk * MB < size * 2 + LIBRARY_BYTES + 64 * MB:
            reason = 'space'
        else:
            elapsed = _benchmark(interrupted)
            if not elapsed or interrupted():
                reason = 'busy'
            elif elapsed > 150:
                reason = 'slow'
            elif total >= 12288 and free >= 4096 and elapsed <= 10:
                tier = 'premium'
            elif total >= 4096 and free >= 1024 and elapsed <= 30:
                tier = 'standard'
    except (ImportError, AttributeError, OSError, ValueError, KeyError):
        reason = 'error'
    return dict(lang=lang, device=device, tier=tier, reason=reason,
                installed=installed, allowed=installed or reason=='ok', bytes=remaining,
                ramMB=total, freeMB=free, diskMB=disk, benchMs=elapsed)


def _digest(path, interrupted):
    digest = sha256()
    with path.open('rb') as source:
        while chunk := source.read(131072):
            if interrupted():
                raise InterruptedError()
            digest.update(chunk)
    return digest.hexdigest()


def download(url, path, expected, interrupted, size):
    if interrupted():
        raise InterruptedError()
    if path.is_symlink():
        raise ValueError('Invalid partial file')
    offset = path.stat().st_size if path.exists() else 0
    if offset >= size:
        if offset == size and _digest(path, interrupted) == expected:
            return
        path.unlink()
        offset = 0
    request = urllib.request.Request(url, headers={'Range': f'bytes={offset}-'} if offset else {})
    with urllib.request.urlopen(request, timeout=25) as response:
        if response.status == 206:
            if response.headers.get('Content-Range') != f'bytes {offset}-{size-1}/{size}':
                path.unlink(missing_ok=True)
                raise ValueError('Bad model range')
        elif response.status == 200:
            offset = 0  # Servers may ignore Range and return a complete file.
        else:
            raise ValueError('Bad model response')
        with path.open('ab' if offset else 'wb') as output:
            while chunk := response.read(131072):
                if interrupted():
                    raise InterruptedError()
                if output.tell()+len(chunk) > size:
                    raise ValueError('Unexpected size')
                output.write(chunk)
    if path.stat().st_size != size:
        raise OSError('Incomplete download')
    if _digest(path, interrupted) != expected:
        path.unlink()
        raise ValueError('Bad asset digest')


class _CheckedReader:
    """Abort even inside a single large model member when telemetry starts."""
    def __init__(self, stream, interrupted):
        self.stream, self.interrupted = stream, interrupted

    def read(self, n):
        if self.interrupted():
            raise InterruptedError()
        return self.stream.read(n)


def install(data, lang, interrupted):
    name, checksum = MODELS[lang]
    dest = data / 'wake'
    dest.mkdir(exist_ok=True, parents=True)
    if interrupted():
        raise InterruptedError()
    with TemporaryDirectory(dir=dest) as temp:
        out = Path(temp)
        library = out / 'vosk.js'
        existing = dest / 'vosk.js'
        if not existing.is_file() or _digest(existing, interrupted) != ENGINE:
            download(LIBRARY, library, ENGINE, interrupted, LIBRARY_BYTES)
        archive = _archive(dest, lang)
        download('https://alphacephei.com/vosk/models/'+name+'.zip', archive, checksum, interrupted, SIZES[lang])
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
                        tar.addfile(info, _CheckedReader(stream, interrupted))
        if interrupted():
            raise InterruptedError()
        if library.exists():
            library.replace(existing)
        bundle.replace(dest/bundle.name)
        archive.unlink()
