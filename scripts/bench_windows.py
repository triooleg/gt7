"""Constrain only a new bench_server process tree with a private Windows Job Object."""
import argparse
import ctypes as c
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

import psutil

ROOT = Path(__file__).resolve().parents[1]
if os.name != "nt":
    raise SystemExit("Windows only")
kernel = c.WinDLL("kernel32", use_last_error=True)
size = c.c_size_t


class Basic(c.Structure):
    _fields_ = [("processTime", c.c_longlong), ("jobTime", c.c_longlong),
                ("flags", w.DWORD), ("minWS", size), ("maxWS", size),
                ("active", w.DWORD), ("affinity", size),
                ("priority", w.DWORD), ("scheduling", w.DWORD)]


class Limits(c.Structure):
    _fields_ = [("basic", Basic), ("io", c.c_ulonglong*6),
                ("processMem", size), ("jobMem", size), ("peakProcess", size), ("peakJob", size)]


def bind(name, result, *args):
    fn = getattr(kernel, name)
    fn.argtypes, fn.restype = args, result
    return fn


create = bind("CreateJobObjectW", w.HANDLE, w.LPVOID, w.LPCWSTR)
configure = bind("SetInformationJobObject", w.BOOL, w.HANDLE, c.c_int, w.LPVOID, w.DWORD)
assign = bind("AssignProcessToJobObject", w.BOOL, w.HANDLE, w.HANDLE)
query = bind("QueryInformationJobObject", w.BOOL, w.HANDLE, c.c_int, w.LPVOID, w.DWORD, w.LPVOID)
thread_handle = bind("OpenThread", w.HANDLE, w.DWORD, w.BOOL, w.DWORD)
resume = bind("ResumeThread", w.DWORD, w.HANDLE)
close = bind("CloseHandle", w.BOOL, w.HANDLE)


def check(ok):
    if not ok:
        raise c.WinError(c.get_last_error())
    return ok


def drain(pipe, buffer):
    with pipe:
        while chunk := pipe.read(4096):
            buffer.extend(chunk)
            del buffer[:-16384]


def run(opts, folder):
    job = check(create(None, None))
    proc = None
    try:
        limits = Limits()
        # JOB_MEMORY (aggregate commit), AFFINITY, DIE_ON_UNHANDLED_EXCEPTION, KILL_ON_JOB_CLOSE
        limits.basic.flags = 0x200 | 0x10 | 0x400 | 0x2000
        limits.basic.affinity = 1 << opts.core
        limits.jobMem = opts.memory*1024**2
        check(configure(job, 9, c.byref(limits), c.sizeof(limits)))
        # Whole-machine CPU rate in hundredths of a percent. ENABLE | HARD_CAP.
        rate = (w.DWORD*2)(5, max(1, round(opts.cpu*100/os.cpu_count())))
        check(configure(job, 15, c.byref(rate), c.sizeof(rate)))
        previous = kernel.SetErrorMode(0x8003)
        try:
            proc = subprocess.Popen([sys.executable, "-B", ROOT/"scripts/bench_server.py",
                                     "--seconds", str(opts.seconds), "--cores", "1", "--hz", "60"],
                                    cwd=ROOT, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, env=dict(os.environ, TEMP=folder, TMP=folder),
                                    creationflags=subprocess.CREATE_NO_WINDOW | 0x4)  # CREATE_SUSPENDED
        finally:
            kernel.SetErrorMode(previous)
        check(assign(job, int(proc._handle)))
        thread = check(thread_handle(2, False, psutil.Process(proc.pid).threads()[0].id))
        try:
            check(resume(thread) == 1)
        finally:
            close(thread)
        output = bytearray()
        reader = threading.Thread(target=drain, args=(proc.stdout, output), daemon=True)
        reader.start()
        try:
            status = proc.wait(timeout=opts.seconds+10)
        except subprocess.TimeoutExpired:
            status = None
        if status is not None:
            reader.join(timeout=2)
        check(query(job, 9, c.byref(limits), c.sizeof(limits), None))
        return dict(exitCode=status, timedOut=status is None, core=opts.core, cpuLimitSystemPct=rate[1]/100,
                    logicalCPUs=os.cpu_count(), commitLimitMiB=opts.memory, peakJobBytes=limits.peakJob,
                    peakProcessBytes=limits.peakProcess, data=json.loads(output) if status == 0 else None)
    finally:
        close(job)
        if proc and proc.poll() is None:
            try:
                proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--core", type=int, default=4)
    parser.add_argument("--seconds", type=int, default=60)
    parser.add_argument("--memory", type=int, default=256, help="job commit limit, MiB")
    parser.add_argument("--cpu", type=float, default=50, help="percentage of one logical CPU")
    args = parser.parse_args()
    if (args.core not in psutil.Process().cpu_affinity() or not 1 <= args.cpu <= 100
            or not 1 <= args.seconds <= 3600 or not 32 <= args.memory <= 4096):
        parser.error("Invalid CPU, duration or memory setting")
    with tempfile.TemporaryDirectory() as tmp:
        print(json.dumps(run(args, tmp)))
