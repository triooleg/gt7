import os,sqlite3,time
from pathlib import Path
os.umask(0o077)
p=Path("data/homecat.sqlite")
if p.exists():
    dest=p.with_name("backup-%d.sqlite"%time.time())
    with sqlite3.connect(p) as source,sqlite3.connect(dest) as out:
        source.backup(out)
        assert out.execute("pragma integrity_check").fetchone()[0]=="ok"
    print(dest)
