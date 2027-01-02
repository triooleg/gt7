"""Lossless SQLite telemetry blocks. One block never crosses a lap or transaction."""
import json
import struct
import zlib

# SQLite preserves BLOBs even in the legacy TEXT column. Frame IDs and seq
# stay individually indexed for replay, stride reads, CSV pagination and cleanup.
BLOCK = b"ARZ1"
POINTER = b"ARP1"
REF = struct.Struct(">QB")
MAX_BYTES = 1024 * 1024
MAX_FRAMES = 200
_encode = json.JSONEncoder(separators=(",", ":")).encode


def insert_frames(db, frames):
    if not frames:
        return
    lid = frames[0]["lid"]
    if len(frames) > MAX_FRAMES or any(f["lid"] != lid for f in frames):
        raise ValueError("Invalid telemetry group")
    raw = list(map(_encode, frames))
    sql = "INSERT INTO samples(lid,seq,data) VALUES(?,?,?)"
    packed = pack(raw)
    if packed is None:
        db.executemany(sql, ((lid, f["seq"], s) for f, s in zip(frames, raw)))
        return
    head = db.execute(sql, (lid, frames[0]["seq"], packed)).lastrowid
    db.executemany(sql, ((lid, f["seq"], POINTER + REF.pack(head, i))
                         for i, f in enumerate(frames[1:], 1)))


def pack(raw):
    if not 2 <= len(raw) <= MAX_FRAMES:
        return None
    size = sum(map(len, raw))
    if size + len(raw) > MAX_BYTES:
        return None
    if any(not s.isascii() or "\n" in s for s in raw):
        return None
    # JSON escapes line breaks. Keep the original numeric spelling, precision,
    # and even the order of optional fields when unpacking.
    payload = BLOCK + zlib.compress("\n".join(raw).encode("ascii"), 3)
    return payload if len(payload) + (len(raw)-1)*(len(POINTER)+REF.size) < size else None


def unpack(blob):
    if not isinstance(blob, bytes) or not blob.startswith(BLOCK):
        raise ValueError("Missing telemetry block")
    decoder = zlib.decompressobj()
    try:
        data = decoder.decompress(blob[len(BLOCK):], MAX_BYTES + 1)
    except zlib.error as exc:
        raise ValueError("Damaged telemetry block") from exc
    if not decoder.eof or decoder.unused_data or len(data) > MAX_BYTES:
        raise ValueError("Invalid telemetry block length")
    rows = data.decode("ascii").split("\n", MAX_FRAMES)
    if not 1 <= len(rows) <= MAX_FRAMES:
        raise ValueError("Invalid telemetry frame count")
    return rows


def reader(db):
    """One cursor-local block cache. A read can begin halfway through a block."""
    cached_head = cached_lid = blob = rows = None

    def remember(value, head, lid):
        nonlocal cached_head, cached_lid, blob, rows
        if blob is None or value != blob:
            rows = unpack(value)
            blob = value
        cached_head, cached_lid = head, lid

    def read(value, lid=None, row_id=None):
        if not isinstance(value, bytes):
            return value
        if value.startswith(BLOCK):
            # An indexed cursor already supplied the head. Other projections
            # still verify its ID and lap with SQLite on the first pointer.
            remember(value, row_id, lid)
            return rows[0]
        if value.startswith(POINTER):
            if len(value) != len(POINTER) + REF.size:
                raise ValueError("Invalid telemetry pointer")
            head, offset = REF.unpack_from(value, len(POINTER))
            if row_id is not None and head + offset != row_id:
                raise ValueError("Telemetry pointer outside block")
            if head != cached_head or lid != cached_lid:
                row = db.execute("SELECT data FROM samples WHERE id=? AND (lid=? OR ? IS NULL)",
                                 (head, lid, lid)).fetchone()
                if not row:
                    raise ValueError("Missing telemetry block")
                remember(row[0], head, lid)
            if not 0 < offset < len(rows):
                raise ValueError("Invalid telemetry offset")
            return rows[offset]
        return value
    return read


def samples(db, sql, args):
    """For sample-only queries with the data column last."""
    read = reader(db)
    lid = args[0] if len(args) == 1 else None
    cursor = db.execute(sql, args)
    if len(cursor.description) == 1:
        for (value,) in cursor:
            yield (read(value, lid),)
    else:
        for row in cursor:
            yield (*row[:-1], read(row[-1], lid))
