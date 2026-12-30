"""Off-process Windows speech engines. No background installs or audio queues."""
import asyncio
import ctypes
import os
from pathlib import Path
import shutil
import subprocess
import sys

from .catalog import BUNDLES


def resources(data):
    if sys.platform != "win32" or sys.version_info[:2] != (3, 12) or sys.maxsize < 2**32:
        return None
    api = ctypes.windll.kernel32
    if not api.IsProcessorFeaturePresent(40):  # PF_AVX2_INSTRUCTIONS_AVAILABLE
        return None
    stats = (ctypes.c_uint64 * 8)()
    stats[0] = ctypes.sizeof(stats)
    if not api.GlobalMemoryStatusEx(ctypes.byref(stats)):
        return None
    return os.cpu_count() or 1, stats[1] >> 20, stats[2] >> 20, shutil.disk_usage(data).free >> 20


def suitable(engine, stats, ready=False):
    if not stats or engine not in BUNDLES:
        return False
    cores, total, free, disk = stats
    return (cores >= 4 and total >= 7168 and free >= (2048 if engine == "faster-whisper" else 1536)
            and disk >= (128 if ready else 1024))


class SpeechPack:
    def __init__(self, data):
        self.data = Path(data).absolute()
        self.worker = self.active = self.installing = None
        self.busy = self.closed = False
        self.invalid = set()

    def _path(self, engine):
        return self.data / "speech-ai" / (engine + "-" + BUNDLES[engine][1][:10])

    async def profile(self):
        stats = await asyncio.to_thread(resources, self.data)
        engines = []
        for engine, (files, _) in BUNDLES.items():
            ready = engine not in self.invalid and self._path(engine).is_dir()
            engines.append(dict(id=engine, ready=ready, supported=suitable(engine, stats, ready),
                                active=self._active(engine),
                                mb=(sum(size for _, size, _ in files) + 999999) // 1000000))
        return dict(available=stats is not None, engines=engines, busy=self.busy)

    def _active(self, engine):
        return self.active == engine and self.worker is not None and self.worker.returncode is None

    async def _stop(self):
        proc, self.worker, self.active = self.worker, None, None
        if proc is not None:
            if proc.returncode is None:
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
            await proc.wait()

    async def _start(self, engine, install, allow_start):
        path = self._path(engine)
        ready = engine not in self.invalid and path.is_dir()
        if not (install or ready) or not suitable(engine, await asyncio.to_thread(resources, self.data), ready):
            return False
        if self._active(engine):
            return True
        if not allow_start:
            return False
        await self._stop()
        if self.closed:
            return False
        self.worker = await asyncio.create_subprocess_exec(
            sys.executable, "-I", "-B", "-m", "windows.ai.worker", engine, str(path),
            "install" if install else "load", stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS)
        line = await asyncio.wait_for(self.worker.stdout.readline(), 480 if install else 30)
        if line != b"ready\n" or self.closed:
            self.invalid.add(engine)
            await self._stop()
            return False
        self.active = engine
        self.invalid.discard(engine)
        return True

    async def _run(self, engine, install=False, audio=None):
        failed = "" if audio else False
        if self.closed or self.busy or engine not in BUNDLES:
            return failed
        self.busy = True
        if install:
            self.installing = asyncio.current_task()
        try:
            if not await self._start(engine, install, allow_start=audio is None):
                return failed
            if audio is None:
                return True
            proc = self.worker
            proc.stdin.write(audio)
            await asyncio.wait_for(proc.stdin.drain(), 0.5)
            result = await asyncio.wait_for(proc.stdout.readline(), 2.5)
            if not result:
                await self._stop()
            return result.decode("utf-8").strip()[:180]
        except asyncio.CancelledError:
            await self._stop()
            raise
        except (OSError, ValueError, asyncio.TimeoutError):
            await self._stop()
            return failed
        finally:
            self.installing = None
            self.busy = False

    async def prepare(self, engine):
        return await self._run(engine)

    async def install(self, engine):
        return await self._run(engine, install=True)

    async def transcribe(self, engine, lang, pcm):
        if (lang not in ("uk", "ru", "en") or not isinstance(pcm, bytes)
                or len(pcm) % 2 or not 9600 <= len(pcm) <= 192000):
            return ""
        return await self._run(engine, audio=lang.encode("ascii") + len(pcm).to_bytes(4, "little") + pcm)

    async def cancel_install(self):
        task = self.installing
        if task and task != asyncio.current_task():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def close(self):
        self.closed = True
        await self.cancel_install()
        await self._stop()
